#include "playerwindow.h"

#include <QCloseEvent>
#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QFileDialog>
#include <QFileInfo>
#include <QHBoxLayout>
#include <QHeaderView>
#include <QInputDialog>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QMenu>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QUrlQuery>
#include <QListWidget>
#include <QMessageBox>
#include <QMediaMetaData>
#include <QPushButton>
#include <QSlider>
#include <QSplitter>
#include <QStackedWidget>
#include <QTableWidget>
#include <QTextBrowser>
#include <QVBoxLayout>
#include <QUrl>
#include <QSettings>
#include <QStatusBar>
#include <algorithm>

namespace {
const QStringList audioExtensions = {"mp3", "m4a", "aac", "flac", "ogg", "opus", "wav", "aif", "aiff", "alac", "mp4", "wma"};

QPushButton *button(const QString &text, QWidget *parent = nullptr)
{
    auto *b = new QPushButton(text, parent);
    b->setCursor(Qt::PointingHandCursor);
    return b;
}
}

PlayerWindow::PlayerWindow(QWidget *parent)
    : QMainWindow(parent), player(new QMediaPlayer(this)), audio(new QAudioOutput(this)),
      sleepTimer(new QTimer(this)), fadeTimer(new QTimer(this)), network(new QNetworkAccessManager(this)),
      songs(nullptr), radioStations(nullptr), favorites(nullptr), playlists(nullptr), pages(nullptr),
      nowTitle(nullptr), nowArtist(nullptr), timerStatus(nullptr), seek(nullptr), volume(nullptr), radioSearch(nullptr)
{
    player->setAudioOutput(audio);
    audio->setVolume(0.8);
    sleepTimer->setInterval(500);
    fadeTimer->setInterval(250);
    connect(sleepTimer, &QTimer::timeout, this, &PlayerWindow::updateSleepUi);
    connect(fadeTimer, &QTimer::timeout, this, [this] {
        if (!fadeOut || fadeDuration <= 0) return;
        const qint64 elapsed = QDateTime::currentMSecsSinceEpoch() - fadeStarted;
        const qreal left = qBound<qreal>(0.0, 1.0 - static_cast<qreal>(elapsed) / fadeDuration, 1.0);
        audio->setVolume(static_cast<float>(left * volume->value() / 100.0));
        if (left <= 0.0) stopForTimer();
    });
    connect(player, &QMediaPlayer::positionChanged, this, [this](qint64 position) {
        if (updatingSeek) return;
        updatingSeek = true;
        seek->setValue(static_cast<int>(position));
        updatingSeek = false;
        if (sleepDeadline > 0 && sleepDeadline - QDateTime::currentMSecsSinceEpoch() <= 30000 && !fadeOut) {
            fadeOut = true;
            fadeStarted = QDateTime::currentMSecsSinceEpoch();
            fadeDuration = qMax(1, static_cast<int>(sleepDeadline - fadeStarted));
            fadeTimer->start();
        }
    });
    connect(player, &QMediaPlayer::durationChanged, this, [this](qint64 duration) {
        seek->setRange(0, static_cast<int>(duration));
        seek->setEnabled(duration > 0);
    });
    connect(player, &QMediaPlayer::metaDataChanged, this, [this] {
        const auto metadata = player->metaData();
        const QString title = metadata.stringValue(QMediaMetaData::Title);
        const QString artist = metadata.stringValue(QMediaMetaData::ContributingArtist);
        if (!title.isEmpty()) nowTitle->setText(title);
        if (!artist.isEmpty()) nowArtist->setText(artist);
    });
    connect(player, &QMediaPlayer::mediaStatusChanged, this, [this](QMediaPlayer::MediaStatus status) {
        if (status != QMediaPlayer::EndOfMedia) return;
        if (sleepDeadline > 0 && sleepDeadline <= QDateTime::currentMSecsSinceEpoch()) return stopForTimer();
        if (!timerSongIds.isEmpty() && songIndex >= 0 && songIndex < queue.size() && timerSongIds.contains(trackKey(queue[songIndex]))) return stopForTimer();
        if (repeatMode == 2) { player->setPosition(0); player->play(); return; }
        if (songIndex + 1 < queue.size()) playIndex(songIndex + 1);
        else if (repeatMode == 1 && !queue.isEmpty()) playIndex(0);
        else updatePlaybackUi();
    });
    connect(player, &QMediaPlayer::playbackStateChanged, this, [this] { updatePlaybackUi(); });
    connect(player, &QMediaPlayer::errorOccurred, this, [this](QMediaPlayer::Error, const QString &message) {
        if (!message.isEmpty()) statusBar()->showMessage(message, 7000);
    });

    QSettings settings;
    folders = settings.value("library/folders", QStringList{QDir::home().filePath("Music")}).toStringList();
    for (const QString &path : settings.value("favorites").toStringList()) favoritePaths.insert(path);
    const auto rawPlaylists = settings.value("playlists").toJsonObject();
    for (auto it = rawPlaylists.begin(); it != rawPlaylists.end(); ++it) {
        QStringList tracks;
        for (const QJsonValue &v : it.value().toArray()) tracks << v.toString();
        playlistPaths.insert(it.key(), tracks);
    }

    buildUi();
    scanLibrary();
}

void PlayerWindow::buildUi()
{
    setWindowTitle("mousiki");
    resize(1120, 760);
    setMinimumSize(720, 520);
    setStyleSheet(R"(
        QMainWindow, QWidget { background: #101512; color: #edf3ef; font-size: 14px; }
        QLabel#brand { color: #a8edbd; font-size: 22px; font-weight: 700; padding: 8px 4px; }
        QPushButton { background: #202a23; border: 1px solid #35453a; border-radius: 8px; padding: 9px 13px; }
        QPushButton:hover { background: #293a2e; border-color: #77bc8b; }
        QPushButton:checked { background: #254b32; border-color: #8ddb9f; }
        QLineEdit, QListWidget, QTableWidget { background: #171e19; border: 1px solid #303b33; border-radius: 7px; padding: 7px; }
        QTableWidget { gridline-color: #28332b; }
        QHeaderView::section { background: #1b241e; border: none; padding: 7px; color: #bac8bd; }
        QSlider::groove:horizontal { height: 5px; background: #39463d; border-radius: 3px; }
        QSlider::sub-page:horizontal { background: #86d69a; border-radius: 3px; }
        QSlider::handle:horizontal { width: 13px; margin: -5px 0; background: #b2f1bf; border-radius: 6px; }
        QStatusBar { color: #a9b8ac; }
    )");

    auto *root = new QWidget(this);
    auto *outer = new QVBoxLayout(root);
    outer->setContentsMargins(18, 14, 18, 12);
    auto *main = new QHBoxLayout;
    auto *nav = new QVBoxLayout;
    auto *brand = new QLabel("mousikí"); brand->setObjectName("brand"); nav->addWidget(brand);
    const QStringList labels = {"Library", "Radio", "Favorites"};
    for (int i = 0; i < labels.size(); ++i) {
        auto *b = button(labels[i]); b->setCheckable(true); if (i == 0) b->setChecked(true);
        nav->addWidget(b);
        connect(b, &QPushButton::clicked, this, [this, i, labels, b] {
            currentPage = labels[i];
            for (auto *child : findChildren<QPushButton *>()) if (child->isCheckable()) child->setChecked(child == b);
            pages->setCurrentIndex(i);
        });
    }
    nav->addStretch();
    auto *addFolders = button("Add music folders"); nav->addWidget(addFolders);
    connect(addFolders, &QPushButton::clicked, this, [this] {
        const QString picked = QFileDialog::getExistingDirectory(this, "Add a music folder", QDir::homePath());
        if (picked.isEmpty()) return;
        if (!folders.contains(picked)) folders << picked;
        QSettings().setValue("library/folders", folders);
        scanLibrary();
    });
    auto *addFilesButton = button("Import music files"); nav->addWidget(addFilesButton);
    connect(addFilesButton, &QPushButton::clicked, this, [this] {
        const QStringList files = QFileDialog::getOpenFileNames(this, "Add music", QDir::homePath(),
            "Audio files (*.mp3 *.m4a *.aac *.flac *.ogg *.opus *.wav *.aif *.aiff *.alac *.mp4 *.wma)");
        addFiles(files, queue.isEmpty());
    });
    main->addLayout(nav, 0);

    pages = new QStackedWidget;
    pages->addWidget(buildLibraryPage());
    pages->addWidget(buildRadioPage());
    pages->addWidget(buildFavoritesPage());
    main->addWidget(pages, 1);
    outer->addLayout(main, 1);

    auto *bar = new QVBoxLayout;
    auto *meta = new QHBoxLayout;
    auto *labelsBox = new QVBoxLayout;
    nowTitle = new QLabel("Nothing playing"); nowTitle->setStyleSheet("font-size: 16px; font-weight: 600;");
    nowArtist = new QLabel("Choose a song or radio station"); nowArtist->setStyleSheet("color: #a9b8ac;");
    labelsBox->addWidget(nowTitle); labelsBox->addWidget(nowArtist); meta->addLayout(labelsBox, 1);
    timerStatus = new QLabel("Sleep timer off"); meta->addWidget(timerStatus);
    auto *timerMenuButton = button("Sleep timer"); meta->addWidget(timerMenuButton);
    connect(timerMenuButton, &QPushButton::clicked, this, [this, timerMenuButton] {
        QMenu menu(this);
        for (int minutes : {5, 10, 15, 30, 45, 60, 90, 120, 240})
            connect(menu.addAction(QString("Stop in %1 minutes").arg(minutes)), &QAction::triggered, this, [this, minutes] { setSleepMinutes(minutes); });
        if (player->source().isLocalFile()) connect(menu.addAction("Stop after this song"), &QAction::triggered, this, &PlayerWindow::setSleepAfterTrack);
        if (sleepDeadline || fadeOut || !timerSongIds.isEmpty()) connect(menu.addAction("Turn timer off"), &QAction::triggered, this, [this] { sleepDeadline = 0; timerSongIds.clear(); fadeOut = false; fadeTimer->stop(); audio->setVolume(volume->value() / 100.0f); sleepTimer->stop(); timerStatus->setText("Sleep timer off"); });
        menu.exec(timerMenuButton->mapToGlobal(QPoint(0, timerMenuButton->height())));
    });
    bar->addLayout(meta);
    seek = new QSlider(Qt::Horizontal); seek->setRange(0, 0); seek->setEnabled(false); bar->addWidget(seek);
    connect(seek, &QSlider::sliderMoved, this, [this](int value) { player->setPosition(value); });
    auto *controls = new QHBoxLayout;
    auto *previous = button("Previous"); auto *play = button("Play / Pause"); auto *next = button("Next");
    auto *repeat = button("Repeat off"); auto *fav = button("♥ Favorite");
    controls->addWidget(previous); controls->addWidget(play); controls->addWidget(next); controls->addWidget(repeat); controls->addWidget(fav); controls->addStretch();
    volume = new QSlider(Qt::Horizontal); volume->setRange(0, 100); volume->setValue(80); volume->setFixedWidth(130); controls->addWidget(new QLabel("Volume")); controls->addWidget(volume);
    bar->addLayout(controls); outer->addLayout(bar);
    setCentralWidget(root);
    connect(previous, &QPushButton::clicked, this, [this] { playIndex(qMax(0, songIndex - 1)); });
    connect(play, &QPushButton::clicked, player, [this] { if (player->playbackState() == QMediaPlayer::PlayingState) player->pause(); else playCurrent(); });
    connect(next, &QPushButton::clicked, this, &PlayerWindow::playNext);
    connect(repeat, &QPushButton::clicked, this, [this, repeat] { repeatMode = (repeatMode + 1) % 3; repeat->setText(QStringList{"Repeat off", "Repeat all", "Repeat one"}[repeatMode]); });
    connect(fav, &QPushButton::clicked, this, [this] { if (songIndex >= 0 && songIndex < queue.size()) toggleFavorite(queue[songIndex]); });
    connect(volume, &QSlider::valueChanged, this, [this](int value) { if (!fadeOut) audio->setVolume(value / 100.0f); });
    statusBar()->showMessage("Local music stays on this computer.");
}

QWidget *PlayerWindow::buildLibraryPage()
{
    auto *page = new QWidget; auto *layout = new QVBoxLayout(page);
    auto *heading = new QLabel("Your music"); heading->setStyleSheet("font-size: 24px; font-weight: 600;"); layout->addWidget(heading);
    songs = new QListWidget; songs->setSelectionMode(QAbstractItemView::SingleSelection); layout->addWidget(songs);
    connect(songs, &QListWidget::itemDoubleClicked, this, [this](QListWidgetItem *item) { playIndex(item->data(Qt::UserRole).toInt()); });
    return page;
}

QWidget *PlayerWindow::buildRadioPage()
{
    auto *page = new QWidget; auto *layout = new QVBoxLayout(page);
    auto *heading = new QLabel("Radio"); heading->setStyleSheet("font-size: 24px; font-weight: 600;"); layout->addWidget(heading);
    auto *row = new QHBoxLayout; radioSearch = new QLineEdit; radioSearch->setPlaceholderText("Station name, genre or country"); auto *search = button("Search"); row->addWidget(radioSearch, 1); row->addWidget(search); layout->addLayout(row);
    radioStations = new QListWidget; layout->addWidget(radioStations);
    connect(search, &QPushButton::clicked, this, [this] {
        QUrl url("https://de1.api.radio-browser.info/json/stations/search");
        QUrlQuery query; query.addQueryItem("name", radioSearch->text().trimmed()); query.addQueryItem("limit", "60"); query.addQueryItem("hidebroken", "true"); url.setQuery(query);
        QNetworkRequest request(url); request.setHeader(QNetworkRequest::UserAgentHeader, "mousiki/1.0");
        auto *reply = network->get(request);
        connect(reply, &QNetworkReply::finished, this, [this, reply] {
            const auto data = QJsonDocument::fromJson(reply->readAll()).array(); reply->deleteLater(); radioStations->clear(); currentSources.clear();
            for (const QJsonValue &value : data) {
                const auto item = value.toObject(); const QString stream = item.value("url_resolved").toString();
                if (!stream.startsWith("https://")) continue;
                const QString name = item.value("name").toString().trimmed(); if (name.isEmpty()) continue;
                auto *row = new QListWidgetItem(name + "  ·  " + item.value("country").toString(), radioStations);
                row->setData(Qt::UserRole, stream); row->setData(Qt::UserRole + 1, name);
            }
            if (radioStations->count() == 0) statusBar()->showMessage("No stations found. Try another search.", 5000);
        });
    });
    connect(radioSearch, &QLineEdit::returnPressed, search, &QPushButton::click);
    connect(radioStations, &QListWidget::itemDoubleClicked, this, [this](QListWidgetItem *item) {
        queue = {{item->data(Qt::UserRole).toString(), item->data(Qt::UserRole + 1).toString(), "Internet radio", true}};
        songIndex = 0; playCurrent();
    });
    return page;
}

QWidget *PlayerWindow::buildFavoritesPage()
{
    auto *page = new QWidget; auto *layout = new QVBoxLayout(page);
    auto *heading = new QLabel("Favorites and playlists"); heading->setStyleSheet("font-size: 24px; font-weight: 600;"); layout->addWidget(heading);
    auto *actions = new QHBoxLayout; auto *newList = button("New playlist"); auto *add = button("Add current song to playlist"); actions->addWidget(newList); actions->addWidget(add); actions->addStretch(); layout->addLayout(actions);
    auto *split = new QSplitter; favorites = new QListWidget; playlists = new QListWidget; split->addWidget(favorites); split->addWidget(playlists); layout->addWidget(split);
    connect(newList, &QPushButton::clicked, this, &PlayerWindow::createPlaylist);
    connect(add, &QPushButton::clicked, this, &PlayerWindow::addCurrentToPlaylist);
    connect(favorites, &QListWidget::itemDoubleClicked, this, [this](QListWidgetItem *item) {
        const QString key = item->data(Qt::UserRole).toString();
        for (int i = 0; i < queue.size(); ++i) if (trackKey(queue[i]) == key) { playIndex(i); return; }
        for (const QString &path : favoritePaths) if (path == key) { addFiles({path}, true); return; }
    });
    connect(playlists, &QListWidget::itemDoubleClicked, this, [this](QListWidgetItem *item) {
        const QString name = item->data(Qt::UserRole).toString(); queue.clear();
        for (const QString &path : playlistPaths.value(name)) queue.push_back({path, displayName(path), QString(), false});
        if (!queue.isEmpty()) playIndex(0);
    });
    refreshFavorites(); refreshPlaylists();
    return page;
}

void PlayerWindow::scanLibrary()
{
    songs->clear();
    QSet<QString> seen;
    for (const QString &folder : folders) {
        if (!QFileInfo(folder).isDir()) continue;
        QDirIterator it(folder, QDir::Files, QDirIterator::Subdirectories);
        while (it.hasNext()) {
            const QString path = it.next();
            if (!audioExtensions.contains(QFileInfo(path).suffix().toLower()) || seen.contains(path)) continue;
            seen.insert(path); queue.push_back({path, displayName(path), QString(), false});
        }
    }
    std::sort(queue.begin(), queue.end(), [](const Track &a, const Track &b) { return a.title.toCaseFolded() < b.title.toCaseFolded(); });
    refreshTracks(); statusBar()->showMessage(QString("Found %1 local audio files").arg(queue.size()), 4000);
}

void PlayerWindow::addFiles(const QStringList &paths, bool playFirst)
{
    for (const QString &path : paths) {
        const QString normalized = QFileInfo(path).absoluteFilePath();
        if (!QFileInfo(normalized).isFile() || !audioExtensions.contains(QFileInfo(normalized).suffix().toLower())) continue;
        bool exists = false; for (const auto &t : queue) if (t.path == normalized) { exists = true; break; }
        if (!exists) queue.push_back({normalized, displayName(normalized), QString(), false});
    }
    refreshTracks();
    if (playFirst && !queue.isEmpty()) playIndex(queue.size() - paths.size());
}

void PlayerWindow::refreshTracks()
{
    if (!songs) return;
    songs->clear();
    for (int i = 0; i < queue.size(); ++i) {
        if (queue[i].radio) continue;
        auto *item = new QListWidgetItem(queue[i].title, songs); item->setToolTip(queue[i].path); item->setData(Qt::UserRole, i);
    }
}

void PlayerWindow::refreshFavorites()
{
    if (!favorites) return;
    favorites->clear();
    for (const QString &path : favoritePaths) { auto *item = new QListWidgetItem(displayName(path), favorites); item->setData(Qt::UserRole, path); item->setToolTip(path); }
}

void PlayerWindow::refreshPlaylists()
{
    if (!playlists) return;
    playlists->clear();
    for (auto it = playlistPaths.cbegin(); it != playlistPaths.cend(); ++it) { auto *item = new QListWidgetItem(QString("%1  ·  %2 songs").arg(it.key()).arg(it.value().size()), playlists); item->setData(Qt::UserRole, it.key()); }
}

void PlayerWindow::playIndex(int index)
{
    if (index < 0 || index >= queue.size()) return;
    songIndex = index; playCurrent();
}

void PlayerWindow::playCurrent()
{
    if (songIndex < 0 || songIndex >= queue.size()) return;
    const auto track = queue[songIndex];
    nowTitle->setText(track.title); nowArtist->setText(track.radio ? "Internet radio" : (track.artist.isEmpty() ? QFileInfo(track.path).absolutePath() : track.artist));
    player->setSource(track.radio ? QUrl(track.path) : QUrl::fromLocalFile(track.path));
    player->play(); updatePlaybackUi();
}

void PlayerWindow::updatePlaybackUi()
{
    if (songIndex >= 0 && songIndex < queue.size() && !queue[songIndex].radio) {
        const auto metadata = player->metaData();
        const QString title = metadata.stringValue(QMediaMetaData::Title);
        const QString artist = metadata.stringValue(QMediaMetaData::ContributingArtist);
        if (!title.isEmpty()) nowTitle->setText(title);
        if (!artist.isEmpty()) nowArtist->setText(artist);
    }
    if (player->playbackState() == QMediaPlayer::PlayingState) statusBar()->showMessage("Playing");
    else if (songIndex >= 0) statusBar()->showMessage("Playback paused");
}

void PlayerWindow::updateSleepUi()
{
    if (sleepDeadline <= 0) {
        if (!timerSongIds.isEmpty() && songIndex >= 0 && songIndex < queue.size() && !timerSongIds.contains(trackKey(queue[songIndex]))) stopForTimer();
        return;
    }
    const qint64 left = sleepDeadline - QDateTime::currentMSecsSinceEpoch();
    if (left <= 0) return stopForTimer();
    const int totalSeconds = static_cast<int>((left + 999) / 1000);
    timerStatus->setText(QString("Stops in %1:%2").arg(totalSeconds / 60, 2, 10, QChar('0')).arg(totalSeconds % 60, 2, 10, QChar('0')));
    if (!fadeOut && left <= 30000) {
        fadeOut = true; fadeStarted = QDateTime::currentMSecsSinceEpoch(); fadeDuration = static_cast<int>(left); fadeTimer->start();
    }
}

void PlayerWindow::setSleepMinutes(int minutes)
{
    sleepDeadline = QDateTime::currentMSecsSinceEpoch() + qBound(1, minutes, 720) * 60000LL;
    timerSongIds.clear(); fadeOut = false; fadeTimer->stop(); audio->setVolume(volume->value() / 100.0f); sleepTimer->start(); updateSleepUi();
}

void PlayerWindow::setSleepAfterTrack()
{
    if (songIndex < 0 || songIndex >= queue.size() || queue[songIndex].radio) { statusBar()->showMessage("Play a local song first", 4000); return; }
    timerSongIds.clear(); timerSongIds << trackKey(queue[songIndex]); sleepDeadline = 0; fadeOut = false; fadeTimer->stop(); audio->setVolume(volume->value() / 100.0f); sleepTimer->start(); timerStatus->setText("Stops after this song");
}

void PlayerWindow::stopForTimer()
{
    player->stop(); player->setSource(QUrl()); fadeTimer->stop(); sleepTimer->stop(); fadeOut = false; sleepDeadline = 0; timerSongIds.clear();
    audio->setVolume(volume->value() / 100.0f); timerStatus->setText("Sleep timer off"); nowTitle->setText("Sleep timer stopped playback"); nowArtist->setText("Your music is paused"); statusBar()->showMessage("Sleep timer stopped playback", 5000);
}

void PlayerWindow::playNext()
{
    if (songIndex + 1 < queue.size()) playIndex(songIndex + 1);
    else if (repeatMode == 1 && !queue.isEmpty()) playIndex(0);
}

void PlayerWindow::toggleFavorite(const Track &track)
{
    const QString key = trackKey(track);
    if (favoritePaths.contains(key)) favoritePaths.remove(key); else favoritePaths.insert(key);
    QStringList persisted = favoritePaths.values(); std::sort(persisted.begin(), persisted.end()); QSettings().setValue("favorites", persisted); refreshFavorites();
}

void PlayerWindow::createPlaylist()
{
    bool ok = false; const QString name = QInputDialog::getText(this, "New playlist", "Playlist name", QLineEdit::Normal, {}, &ok).trimmed();
    if (!ok || name.isEmpty()) return;
    if (playlistPaths.contains(name)) { QMessageBox::information(this, "Playlist exists", "Choose another playlist name."); return; }
    playlistPaths.insert(name, {}); QJsonObject json; for (auto it = playlistPaths.cbegin(); it != playlistPaths.cend(); ++it) { QJsonArray values; for (const QString &path : it.value()) values.append(path); json.insert(it.key(), values); } QSettings().setValue("playlists", json); refreshPlaylists();
}

void PlayerWindow::addCurrentToPlaylist()
{
    if (songIndex < 0 || songIndex >= queue.size() || queue[songIndex].radio) { statusBar()->showMessage("Choose a local song first", 4000); return; }
    if (playlistPaths.isEmpty()) createPlaylist();
    if (playlistPaths.isEmpty()) return;
    QStringList names = playlistPaths.keys(); names.sort(); bool ok = false; const QString name = QInputDialog::getItem(this, "Add to playlist", "Playlist", names, 0, false, &ok);
    if (!ok) return;
    QStringList tracks = playlistPaths.value(name); const QString path = queue[songIndex].path; if (!tracks.contains(path)) tracks << path;
    playlistPaths[name] = tracks; QJsonObject json; for (auto it = playlistPaths.cbegin(); it != playlistPaths.cend(); ++it) { QJsonArray values; for (const QString &p : it.value()) values.append(p); json.insert(it.key(), values); } QSettings().setValue("playlists", json); refreshPlaylists();
}

QString PlayerWindow::trackKey(const Track &track) const { return track.radio ? track.path : QFileInfo(track.path).absoluteFilePath(); }
QString PlayerWindow::displayName(const QString &path) { const QString base = QFileInfo(path).completeBaseName(); return base.isEmpty() ? QFileInfo(path).fileName() : base; }

void PlayerWindow::closeEvent(QCloseEvent *event)
{
    QSettings().setValue("library/folders", folders);
    event->accept();
}

