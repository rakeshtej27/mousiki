#include "playerwindow.h"

#include "glyphs.h"
#include "miniplayer.h"
#include "winthumbbar.h"

#include <QApplication>
#include <QClipboard>
#include <QCloseEvent>
#include <QComboBox>
#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QFileDialog>
#include <QFileInfo>
#include <QFrame>
#include <QHBoxLayout>
#include <QHeaderView>
#include <QInputDialog>
#include <QIcon>
#include <QLineEdit>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QMenu>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QPainter>
#include <QPixmap>
#include <QRandomGenerator>
#include <QSignalBlocker>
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
#include <QGroupBox>
#include <QScrollArea>
#include <QUrl>
#include <QSettings>
#include <QStandardItemModel>
#include <QScreen>
#include <QStandardPaths>
#include <QStatusBar>
#include <QStorageInfo>
#include <QtConcurrent/QtConcurrentRun>
#include <algorithm>
#include <limits>

namespace {
const QStringList audioExtensions = {"mp3", "m4a", "aac", "flac", "ogg", "opus", "wav", "aif", "aiff", "alac", "mp4", "wma"};

QPushButton *button(const QString &text, QWidget *parent = nullptr)
{
    auto *b = new QPushButton(text, parent);
    b->setCursor(Qt::PointingHandCursor);
    return b;
}

bool skipSystemDirectory(const QString &path)
{
    const QString clean = QDir::cleanPath(path);
#ifdef Q_OS_WIN
    const QString name = QFileInfo(clean).fileName().toCaseFolded();
    const QString parent = QFileInfo(clean).absolutePath();
    const QString root = QStorageInfo(clean).rootPath();
    return QDir::cleanPath(parent).compare(QDir::cleanPath(root), Qt::CaseInsensitive) == 0
        && QStringList{"windows", "$recycle.bin",
                       "system volume information", "recovery", "perflogs"}.contains(name);
#elif defined(Q_OS_MACOS)
    for (const QString &prefix : {"/System", "/Library", "/private/var", "/dev", "/Volumes/Recovery"})
        if (clean == prefix || clean.startsWith(prefix + QDir::separator())) return true;
#else
    for (const QString &prefix : {"/proc", "/sys", "/dev", "/run", "/tmp", "/var", "/usr", "/bin",
                                  "/sbin", "/lib", "/lib64", "/etc", "/boot", "/snap"})
        if (clean == prefix || clean.startsWith(prefix + QDir::separator())) return true;
#endif
    return false;
}

QStringList scanAudioFiles(const QStringList &roots)
{
    QStringList pending = roots;
    QSet<QString> visitedDirs;
    QSet<QString> seenFiles;
    QStringList found;
    const QDir::Filters filters = QDir::Files | QDir::Dirs | QDir::NoDotAndDotDot | QDir::NoSymLinks | QDir::Hidden | QDir::System;
    while (!pending.isEmpty()) {
        const QString folder = QDir::cleanPath(pending.takeLast());
        if (visitedDirs.contains(folder) || skipSystemDirectory(folder)) continue;
        visitedDirs.insert(folder);
        const QFileInfoList entries = QDir(folder).entryInfoList(filters, QDir::Name | QDir::DirsFirst);
        for (const QFileInfo &entry : entries) {
            const QString path = QDir::cleanPath(entry.absoluteFilePath());
            if (entry.isDir()) {
                if (!skipSystemDirectory(path)) pending.push_back(path);
                continue;
            }
            if (!entry.isFile() || !audioExtensions.contains(entry.suffix().toLower()) || seenFiles.contains(path)) continue;
            seenFiles.insert(path);
            found.push_back(path);
        }
    }
    std::sort(found.begin(), found.end(), [](const QString &a, const QString &b) { return a.toCaseFolded() < b.toCaseFolded(); });
    return found;
}

}

PlayerWindow::PlayerWindow(QWidget *parent)
    : QMainWindow(parent), player(new QMediaPlayer(this)), audio(new QAudioOutput(this)),
      sleepTimer(new QTimer(this)), fadeTimer(new QTimer(this)), network(new QNetworkAccessManager(this)),
      songs(nullptr), radioStations(nullptr), favorites(nullptr), playlists(nullptr), pages(nullptr),
      scanLocations(nullptr),
      scannedTracks(nullptr), scanStatus(nullptr), scannedPath(nullptr),
      nowTitle(nullptr), nowArtist(nullptr), timerStatus(nullptr), seek(nullptr), volume(nullptr), radioSearch(nullptr),
      scanWatcher(new QFutureWatcher<QStringList>(this))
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
        updateMiniPlayerUi();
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
        updateMiniPlayerUi();
    });
    connect(player, &QMediaPlayer::metaDataChanged, this, [this] {
        const auto metadata = player->metaData();
        const QString title = metadata.stringValue(QMediaMetaData::Title);
        const QString artist = metadata.stringValue(QMediaMetaData::ContributingArtist);
        if (!title.isEmpty()) nowTitle->setText(title);
        if (!artist.isEmpty()) nowArtist->setText(artist);
        coverArt = metadata.value(QMediaMetaData::CoverArtImage).value<QImage>();
        if (coverArt.isNull()) coverArt = metadata.value(QMediaMetaData::ThumbnailImage).value<QImage>();
        updatePlaybackUi();
    });
    connect(player, &QMediaPlayer::mediaStatusChanged, this, [this](QMediaPlayer::MediaStatus status) {
        if (status != QMediaPlayer::EndOfMedia) return;
        if (sleepDeadline > 0 && sleepDeadline <= QDateTime::currentMSecsSinceEpoch()) return stopForTimer();
        if (!timerSongIds.isEmpty() && songIndex >= 0 && songIndex < queue.size() && timerSongIds.contains(trackKey(queue[songIndex]))) return stopForTimer();
        if (repeatMode == 2) { player->setPosition(0); player->play(); return; }
        if (shuffleEnabled) return playNext();
        if (songIndex + 1 < queue.size()) playIndex(songIndex + 1);
        else if (repeatMode == 1 && !queue.isEmpty()) playIndex(0);
        else updatePlaybackUi();
    });
    connect(player, &QMediaPlayer::playbackStateChanged, this, [this] { updatePlaybackUi(); });
    connect(player, &QMediaPlayer::errorOccurred, this, [this](QMediaPlayer::Error, const QString &message) {
        if (!message.isEmpty()) statusBar()->showMessage(message, 7000);
    });
    connect(scanWatcher, &QFutureWatcher<QStringList>::finished, this, [this] {
        libraryTracks.clear();
        const QStringList found = scanWatcher->result();
        libraryTracks.reserve(found.size());
        for (const QString &path : found) libraryTracks.push_back({path, displayName(path), QString(), false});
        refreshTracks();
        refreshScannedTracks();
        scanStatus->setText(QString("Scan finished. Found %1 audio files across mounted drives and selected folders.").arg(libraryTracks.size()));
        statusBar()->showMessage(QString("Found %1 local audio files").arg(libraryTracks.size()), 5000);
    });

    QSettings settings;
    themeName = settings.value("appearance/theme", "plum").toString();
    autoScan = settings.value("library/autoScan", true).toBool();
    folders = settings.value("library/folders").toStringList();
    scanRoots = settings.value("library/selectedRoots").toStringList();
    if (!settings.contains("library/selectedRoots")) {
        for (const auto location : {QStandardPaths::MusicLocation, QStandardPaths::DownloadLocation,
                                    QStandardPaths::DocumentsLocation, QStandardPaths::DesktopLocation}) {
            const QString path = QStandardPaths::writableLocation(location);
            if (QFileInfo(path).isDir()) scanRoots << QDir::cleanPath(path);
        }
        scanRoots.append(folders);
        scanRoots.removeDuplicates();
        settings.setValue("library/selectedRoots", scanRoots);
    }
    eqEnabled = settings.value("equalizer/enabled", false).toBool();
    eqPresetName = settings.value("equalizer/preset", "Flat").toString();
    eqGains.clear();
    for (const QVariant &gain : settings.value("equalizer/gains").toList()) eqGains.push_back(gain.toDouble());
    if (eqGains.size() != 5) eqGains = QVector<double>(5, 0.0);
    for (const QString &path : settings.value("favorites").toStringList()) favoritePaths.insert(path);
    const auto rawPlaylists = settings.value("playlists").toJsonObject();
    for (auto it = rawPlaylists.begin(); it != rawPlaylists.end(); ++it) {
        QStringList tracks;
        for (const QJsonValue &v : it.value().toArray()) tracks << v.toString();
        playlistPaths.insert(it.key(), tracks);
    }

    buildUi();
    buildMiniPlayer();
#ifdef Q_OS_WIN
    thumbBar = new winthumb::ThumbBar(reinterpret_cast<void *>(winId()), [this](winthumb::Button which) {
        switch (which) {
        case winthumb::Like: toggleCurrentFavorite(); break;
        case winthumb::Previous: playPrevious(); break;
        case winthumb::PlayPause:
            if (player->playbackState() == QMediaPlayer::PlayingState) player->pause();
            else playCurrent();
            break;
        case winthumb::Next: playNext(); break;
        default: break;
        }
    });
    updateTaskbarControls();
#endif
    if (autoScan) scanLibrary();
}

PlayerWindow::~PlayerWindow()
{
    delete mini;
#ifdef Q_OS_WIN
    delete thumbBar;
#endif
}

bool PlayerWindow::nativeEvent(const QByteArray &eventType, void *message, qintptr *result)
{
#ifdef Q_OS_WIN
    if (thumbBar && message && thumbBar->handleNativeEvent(message)) {
        if (result) *result = 0;
        return true;
    }
#endif
    return QMainWindow::nativeEvent(eventType, message, result);
}

void PlayerWindow::updateTaskbarControls()
{
#ifdef Q_OS_WIN
    if (!thumbBar) return;
    const bool hasTrack = songIndex >= 0 && songIndex < queue.size() && !player->source().isEmpty();
    const bool playing = player->playbackState() == QMediaPlayer::PlayingState;
    const bool liked = hasTrack && favoritePaths.contains(trackKey(queue[songIndex]));
    const bool canGoNext = hasTrack && (songIndex + 1 < queue.size() || repeatMode == 1 || (shuffleEnabled && queue.size() > 1));
    const int size = qMax(16, qRound(16 * devicePixelRatioF()));
    auto icon = [size](glyphs::Kind kind, bool enabled) {
        const QImage image = glyphs::render(kind, size, enabled ? QColor(Qt::white) : QColor(255, 255, 255, 90)).convertToFormat(QImage::Format_ARGB32_Premultiplied);
        winthumb::Image out;
        out.size = image.width();
        out.bgra.assign(image.constBits(), image.constBits() + image.sizeInBytes());
        return out;
    };
    thumbBar->set(winthumb::Like, icon(liked ? glyphs::Kind::CheckCircle : glyphs::Kind::AddCircle, hasTrack),
                  liked ? L"Remove from favorites" : L"Add to favorites", hasTrack);
    thumbBar->set(winthumb::Previous, icon(glyphs::Kind::Previous, hasTrack), L"Previous", hasTrack);
    thumbBar->set(winthumb::PlayPause, icon(playing ? glyphs::Kind::Pause : glyphs::Kind::Play, hasTrack), playing ? L"Pause" : L"Play", hasTrack);
    thumbBar->set(winthumb::Next, icon(glyphs::Kind::Next, canGoNext), L"Next", canGoNext);
#endif
}

void PlayerWindow::buildUi()
{
    setWindowTitle("mousiki");
    resize(1120, 760);
    setMinimumSize(720, 520);
    auto *root = new QWidget(this);
    root->setObjectName("appRoot");
    auto *outer = new QVBoxLayout(root);
    outer->setContentsMargins(16, 14, 16, 12);
    outer->setSpacing(12);
    auto *main = new QHBoxLayout;
    main->setSpacing(14);
    auto *navPanel = new QFrame;
    navPanel->setObjectName("navigation");
    navPanel->setFixedWidth(200);
    auto *nav = new QVBoxLayout(navPanel);
    nav->setContentsMargins(12, 14, 12, 14);
    nav->setSpacing(6);
    auto *brand = new QLabel("mousikí"); brand->setObjectName("brand"); nav->addWidget(brand);
    const QStringList labels = {"♫   Library", "▣   Radio", "♡   Favorites", "⚙   Settings"};
    for (int i = 0; i < labels.size(); ++i) {
        auto *b = button(labels[i]); b->setCheckable(true); if (i == 0) b->setChecked(true);
        b->setObjectName("navButton");
        b->setMinimumHeight(44);
        nav->addWidget(b);
        connect(b, &QPushButton::clicked, this, [this, i, labels, b] {
            currentPage = labels[i];
            for (auto *child : findChildren<QPushButton *>(QString(), Qt::FindChildrenRecursively))
                if (child->objectName() == "navButton" && child->isCheckable()) child->setChecked(child == b);
            pages->setCurrentIndex(i);
        });
    }
    nav->addStretch();
    auto *addFolders = button("Add music folders"); nav->addWidget(addFolders);
    connect(addFolders, &QPushButton::clicked, this, [this] {
        const QString picked = QFileDialog::getExistingDirectory(this, "Add a music folder", QDir::homePath());
        if (picked.isEmpty()) return;
        const QString clean = QDir::cleanPath(QFileInfo(picked).absoluteFilePath());
        if (!folders.contains(clean)) folders << clean;
        if (!scanRoots.contains(clean)) scanRoots << clean;
        refreshScanLocations();
        saveScanLocations();
        scanLibrary();
    });
    auto *addFilesButton = button("Import music files"); nav->addWidget(addFilesButton);
    connect(addFilesButton, &QPushButton::clicked, this, [this] {
        const QStringList files = QFileDialog::getOpenFileNames(this, "Add music", QDir::homePath(),
            "Audio files (*.mp3 *.m4a *.aac *.flac *.ogg *.opus *.wav *.aif *.aiff *.alac *.mp4 *.wma)");
        addFiles(files, queue.isEmpty());
    });
    main->addWidget(navPanel, 0);

    pages = new QStackedWidget;
    pages->addWidget(buildLibraryPage());
    pages->addWidget(buildRadioPage());
    pages->addWidget(buildFavoritesPage());
    pages->addWidget(buildSettingsPage());
    main->addWidget(pages, 1);
    outer->addLayout(main, 1);

    auto *playerPanel = new QFrame;
    playerPanel->setObjectName("playerbar");
    auto *bar = new QVBoxLayout(playerPanel);
    bar->setContentsMargins(14, 10, 14, 10);
    bar->setSpacing(7);
    auto *meta = new QHBoxLayout;
    auto *labelsBox = new QVBoxLayout;
    nowTitle = new QLabel("Nothing playing"); nowTitle->setStyleSheet("font-size: 16px; font-weight: 600;");
    nowArtist = new QLabel("Choose a song or radio station"); nowArtist->setObjectName("mutedLabel");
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
    auto *previous = button("⏮"); previous->setObjectName("transportButton"); previous->setAccessibleName("Previous track");
    auto *play = button("▶"); play->setObjectName("playButton"); play->setAccessibleName("Play or pause");
    auto *next = button("⏭"); next->setObjectName("transportButton"); next->setAccessibleName("Next track");
    auto *repeat = button("↻"); repeat->setObjectName("transportButton"); repeat->setCheckable(true); repeat->setToolTip("Repeat off");
    repeatButton = repeat;
    auto *fav = button("♡"); fav->setObjectName("transportButton"); fav->setAccessibleName("Favorite current track");
    auto *miniButton = button("▣"); miniButton->setObjectName("transportButton"); miniButton->setAccessibleName("Open mini player"); miniButton->setToolTip("Open mini player");
    controls->addWidget(previous); controls->addWidget(play); controls->addWidget(next); controls->addWidget(repeat); controls->addWidget(fav); controls->addStretch(); controls->addWidget(miniButton);
    volume = new QSlider(Qt::Horizontal); volume->setRange(0, 100); volume->setValue(80); volume->setFixedWidth(130); controls->addWidget(new QLabel("Volume")); controls->addWidget(volume);
    bar->addLayout(controls); outer->addWidget(playerPanel);
    setCentralWidget(root);
    applyTheme(themeName);
    connect(previous, &QPushButton::clicked, this, &PlayerWindow::playPrevious);
    connect(play, &QPushButton::clicked, player, [this] { if (player->playbackState() == QMediaPlayer::PlayingState) player->pause(); else playCurrent(); });
    connect(next, &QPushButton::clicked, this, &PlayerWindow::playNext);
    connect(repeat, &QPushButton::clicked, this, &PlayerWindow::cycleRepeat);
    connect(fav, &QPushButton::clicked, this, [this] { if (songIndex >= 0 && songIndex < queue.size()) toggleFavorite(queue[songIndex]); });
    connect(miniButton, &QPushButton::clicked, this, &PlayerWindow::showMiniPlayer);
    connect(volume, &QSlider::valueChanged, this, [this](int value) { if (!fadeOut) audio->setVolume(value / 100.0f); });
    statusBar()->showMessage("Local music stays on this computer.");
}

QWidget *PlayerWindow::buildLibraryPage()
{
    auto *page = new QWidget; auto *layout = new QVBoxLayout(page);
    auto *heading = new QLabel("Your music"); heading->setStyleSheet("font-size: 24px; font-weight: 600;"); layout->addWidget(heading);
    songs = new QListWidget; songs->setSelectionMode(QAbstractItemView::SingleSelection); layout->addWidget(songs);
    connect(songs, &QListWidget::itemDoubleClicked, this, [this](QListWidgetItem *item) { queue = libraryTracks; playIndex(item->data(Qt::UserRole).toInt()); });
    return page;
}

void PlayerWindow::buildMiniPlayer()
{
    mini = new MiniPlayer;
    connect(mini, &MiniPlayer::previousRequested, this, &PlayerWindow::playPrevious);
    connect(mini, &MiniPlayer::nextRequested, this, &PlayerWindow::playNext);
    connect(mini, &MiniPlayer::playPauseRequested, this, [this] {
        if (player->playbackState() == QMediaPlayer::PlayingState) player->pause();
        else playCurrent();
    });
    connect(mini, &MiniPlayer::shuffleRequested, this, &PlayerWindow::toggleShuffle);
    connect(mini, &MiniPlayer::repeatRequested, this, &PlayerWindow::cycleRepeat);
    connect(mini, &MiniPlayer::likeRequested, this, &PlayerWindow::toggleCurrentFavorite);
    connect(mini, &MiniPlayer::shareRequested, this, &PlayerWindow::copySongName);
    connect(mini, &MiniPlayer::seekRequested, player, [this](qint64 ms) { player->setPosition(ms); });
    connect(mini, &MiniPlayer::muteRequested, this, [this] { audio->setMuted(!audio->isMuted()); });
    connect(audio, &QAudioOutput::mutedChanged, this, [this] { updateMiniPlayerUi(); });
    connect(mini, &MiniPlayer::closeRequested, mini, &QWidget::hide);
    connect(mini, &MiniPlayer::mainWindowRequested, this, [this] {
        setWindowState(windowState() & ~Qt::WindowMinimized);
        show(); raise(); activateWindow();
    });
    applyTheme(themeName);   // gives the mini player the theme's colours
    updateMiniPlayerUi();
}

void PlayerWindow::showMiniPlayer()
{
    updateMiniPlayerUi();
    if (!mini->property("placed").toBool()) {   // first time: near the bottom right of the main window's screen
        const QRect area = screen()->availableGeometry();
        mini->move(area.right() - mini->width() - 24, area.bottom() - mini->height() - 24);
        mini->setProperty("placed", true);
    }
    mini->show(); mini->raise(); mini->activateWindow();
}

void PlayerWindow::loadFolderCover(const QString &songPath)
{
    coverFromFolder.clear();
    const QDir folder = QFileInfo(songPath).absoluteDir();
    for (const char *name : {"cover.jpg", "cover.png", "folder.jpg", "front.jpg"})
        if (folder.exists(name)) { coverFromFolder = folder.filePath(name); return; }
}

void PlayerWindow::toggleCurrentFavorite()
{
    if (songIndex < 0 || songIndex >= queue.size()) return;
    toggleFavorite(queue[songIndex]);
}

void PlayerWindow::copySongName()
{
    if (songIndex < 0 || songIndex >= queue.size()) return;
    const auto metadata = player->metaData();
    const QString artist = metadata.stringValue(QMediaMetaData::ContributingArtist);
    QApplication::clipboard()->setText(artist.isEmpty() ? nowTitle->text() : artist + " - " + nowTitle->text());
    statusBar()->showMessage("Song name copied", 3000);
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
        for (int i = 0; i < libraryTracks.size(); ++i) if (trackKey(libraryTracks[i]) == key) { queue = libraryTracks; playIndex(i); return; }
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

QWidget *PlayerWindow::buildSettingsPage()
{
    auto *page = new QWidget;
    page->setObjectName("settingsPage");
    auto *layout = new QVBoxLayout(page);
    layout->setContentsMargins(16, 14, 16, 14);
    layout->setSpacing(12);
    auto *heading = new QLabel("Settings");
    heading->setStyleSheet("font-size: 24px; font-weight: 600;");
    layout->addWidget(heading);

    auto *themeGroup = new QGroupBox("Theme");
    auto *themeLayout = new QHBoxLayout(themeGroup);
    themeLayout->addWidget(new QLabel("App colors"));
    themeSelect = new QComboBox;
    const auto addTheme = [this](const QString &name, const QString &id, const QColor &color) {
        QPixmap swatch(18, 18);
        swatch.fill(Qt::transparent);
        QPainter painter(&swatch);
        painter.setRenderHint(QPainter::Antialiasing);
        painter.setPen(Qt::NoPen);
        painter.setBrush(color);
        painter.drawEllipse(1, 1, 16, 16);
        themeSelect->addItem(QIcon(swatch), name, id);
    };
    addTheme("Moss", "moss", QColor("#86c9a2"));
    addTheme("Onyx", "onyx", QColor("#9fd6b4"));
    addTheme("Tide", "tide", QColor("#8fbbe0"));
    addTheme("Ember", "ember", QColor("#dfaa73"));
    addTheme("Plum", "plum", QColor("#8995d0"));
    addTheme("Paper", "paper", QColor("#23684a"));
    const int themeIndex = themeSelect->findData(themeName);
    themeSelect->setCurrentIndex(themeIndex >= 0 ? themeIndex : themeSelect->findData("plum"));
    themeLayout->addWidget(themeSelect, 1);
    layout->addWidget(themeGroup);
    connect(themeSelect, qOverload<int>(&QComboBox::currentIndexChanged), this, [this](int index) {
        if (index >= 0) applyTheme(themeSelect->itemData(index).toString());
    });

    auto *eqGroup = new QGroupBox("Equalizer");
    auto *eqLayout = new QVBoxLayout(eqGroup);
    eqLayout->setContentsMargins(18, 24, 18, 16);
    auto *powerRow = new QHBoxLayout;
    auto *eqPowerLabel = new QLabel("On (your own files)");
    powerRow->addWidget(eqPowerLabel);
    powerRow->addStretch();
    auto *eqToggle = new QSlider(Qt::Horizontal);
    eqToggle->setObjectName("eqToggle");
    eqToggle->setRange(0, 1);
    eqToggle->setValue(eqEnabled ? 1 : 0);
    eqToggle->setFixedSize(48, 28);
    eqToggle->setAccessibleName("Equalizer for local files");
    powerRow->addWidget(eqToggle);
    eqLayout->addLayout(powerRow);

    const QStringList presets = {"Flat", "Bass boost", "Treble boost", "Vocal", "Rock", "Pop", "Jazz", "Classical", "Electronic", "Hip hop"};
    auto *presetStrip = new QScrollArea;
    presetStrip->setWidgetResizable(false);
    presetStrip->setFrameShape(QFrame::NoFrame);
    presetStrip->setHorizontalScrollBarPolicy(Qt::ScrollBarAsNeeded);
    presetStrip->setVerticalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
    presetStrip->setFixedHeight(48);
    auto *presetWidget = new QWidget;
    auto *presetLayout = new QHBoxLayout(presetWidget);
    presetLayout->setContentsMargins(2, 2, 2, 4);
    presetLayout->setSpacing(8);
    eqPresetButtons.clear();
    for (const QString &preset : presets) {
        auto *presetButton = button(preset);
        presetButton->setObjectName("eqPreset");
        presetButton->setCheckable(true);
        presetButton->setChecked(eqPresetName == preset);
        presetLayout->addWidget(presetButton);
        eqPresetButtons.push_back(presetButton);
        connect(presetButton, &QPushButton::clicked, this, [this, preset] { applyEqPreset(preset); });
    }
    presetStrip->setWidget(presetWidget);
    eqLayout->addWidget(presetStrip);

    const QStringList bandLabels = {"60 Hz", "230 Hz", "910 Hz", "3.6 kHz", "14 kHz"};
    auto *bands = new QVBoxLayout;
    bands->setSpacing(10);
    eqSliders.clear();
    eqGainLabels.clear();
    for (int i = 0; i < bandLabels.size(); ++i) {
        auto *band = new QHBoxLayout;
        auto *name = new QLabel(bandLabels[i]);
        name->setMinimumWidth(62);
        name->setObjectName("mutedLabel");
        auto *slider = new QSlider(Qt::Horizontal);
        slider->setRange(-12, 12);
        slider->setValue(qRound(eqGains[i]));
        auto *value = new QLabel(QString::number(qRound(eqGains[i])) + " dB");
        value->setAlignment(Qt::AlignRight | Qt::AlignVCenter);
        value->setMinimumWidth(48);
        value->setObjectName("mutedLabel");
        eqSliders.push_back(slider);
        eqGainLabels.push_back(value);
        band->addWidget(name);
        band->addWidget(slider, 1);
        band->addWidget(value);
        bands->addLayout(band);
        connect(slider, &QSlider::valueChanged, this, [this, value, i](int gain) {
            eqGains[i] = gain;
            value->setText(QString::number(gain) + " dB");
            eqPresetName = "Custom";
            for (auto *presetButton : eqPresetButtons) presetButton->setChecked(false);
            QSettings().setValue("equalizer/preset", "Custom");
            QVariantList saved; for (double g : eqGains) saved << g;
            QSettings().setValue("equalizer/gains", saved);
        });
    }
    eqLayout->addLayout(bands);
    auto *reset = button("Reset");
    reset->setObjectName("eqReset");
    eqLayout->addWidget(reset, 0, Qt::AlignLeft);
    layout->addWidget(eqGroup);

    connect(eqToggle, &QSlider::valueChanged, this, [this](int value) {
        eqEnabled = value != 0;
        QSettings().setValue("equalizer/enabled", eqEnabled);
    });
    connect(reset, &QPushButton::clicked, this, [this] { applyEqPreset("Flat"); });

    auto *scanGroup = new QGroupBox("Music on this PC");
    auto *scanLayout = new QVBoxLayout(scanGroup);
    auto *autoRow = new QHBoxLayout;
    autoRow->addWidget(new QLabel("Scan automatically"));
    autoRow->addStretch();
    auto *autoToggle = new QSlider(Qt::Horizontal);
    autoToggle->setObjectName("eqToggle");
    autoToggle->setAccessibleName("Scan automatically");
    autoToggle->setRange(0, 1);
    autoToggle->setValue(autoScan ? 1 : 0);
    autoToggle->setFixedSize(48, 28);
    autoRow->addWidget(autoToggle);
    scanLayout->addLayout(autoRow);
    auto *scanButton = button("Scan now");
    scanLayout->addWidget(scanButton, 0, Qt::AlignLeft);
    auto *locationRow = new QHBoxLayout;
    locationRow->addWidget(new QLabel("Looks in"));
    scanLocations = new QComboBox;
    scanLocations->setEditable(true);
    scanLocations->lineEdit()->setReadOnly(true);
    scanLocations->setInsertPolicy(QComboBox::NoInsert);
    scanLocations->setMaxVisibleItems(12);
    scanLocations->setMinimumWidth(420);
    locationRow->addWidget(scanLocations, 1);
    auto *addFolder = button("Add folder…");
    locationRow->addWidget(addFolder);
    scanLayout->addLayout(locationRow);
    scanStatus = new QLabel(autoScan ? "Scanning has not started yet." : "Automatic scanning is off.");
    scanStatus->setObjectName("mutedLabel");
    scanStatus->setWordWrap(true);
    scanLayout->addWidget(scanStatus);
    scanLayout->addWidget(new QLabel("Scanned song and file location"));
    scannedTracks = new QComboBox;
    scannedTracks->setSizeAdjustPolicy(QComboBox::AdjustToMinimumContentsLengthWithIcon);
    scannedTracks->setMinimumContentsLength(45);
    scanLayout->addWidget(scannedTracks);
    scannedPath = new QLabel("The full file path appears here after a scan.");
    scannedPath->setObjectName("mutedLabel");
    scannedPath->setTextInteractionFlags(Qt::TextSelectableByMouse | Qt::TextSelectableByKeyboard);
    scannedPath->setWordWrap(true);
    scanLayout->addWidget(scannedPath);
    layout->addWidget(scanGroup);
    layout->addStretch();

    refreshScanLocations();
    auto *scanModel = qobject_cast<QStandardItemModel *>(scanLocations->model());
    connect(scanModel, &QStandardItemModel::itemChanged, this, [this](QStandardItem *) {
        saveScanLocations();
        updateScanLocationsLabel();
    });
    connect(scanLocations, qOverload<int>(&QComboBox::activated), this, [this](int index) {
        if (index > 0) QTimer::singleShot(0, this, [this] { scanLocations->setCurrentIndex(0); updateScanLocationsLabel(); });
    });
    connect(addFolder, &QPushButton::clicked, this, [this] {
        const QString picked = QFileDialog::getExistingDirectory(this, "Add a folder to scan", QDir::homePath());
        if (picked.isEmpty()) return;
        const QString path = QDir::cleanPath(QFileInfo(picked).absoluteFilePath());
        if (!folders.contains(path)) folders << path;
        if (!scanRoots.contains(path)) scanRoots << path;
        refreshScanLocations();
        saveScanLocations();
    });
    connect(scanButton, &QPushButton::clicked, this, &PlayerWindow::scanLibrary);
    connect(autoToggle, &QSlider::valueChanged, this, [this, autoToggle](int value) {
        autoScan = value != 0;
        QSettings().setValue("library/autoScan", autoScan);
        if (autoScan) scanLibrary();
        else scanStatus->setText("Automatic scanning is off.");
    });

    connect(scannedTracks, qOverload<int>(&QComboBox::currentIndexChanged), this, [this](int index) {
        scannedPath->setText(index >= 0 ? scannedTracks->itemData(index, Qt::UserRole).toString()
                                        : "The full file path appears here after a scan.");
    });
    auto *scroll = new QScrollArea;
    scroll->setWidgetResizable(true);
    scroll->setFrameShape(QFrame::NoFrame);
    scroll->setWidget(page);
    return scroll;
}

void PlayerWindow::applyTheme(const QString &requestedTheme)
{
    struct Palette {
        QString background;
        QString surface;
        QString raised;
        QString border;
        QString accent;
        QString text;
        QString muted;
        QString input;
        QString onAccent;
    };
    static const QHash<QString, Palette> palettes = {
        {"moss", {"#0f2119", "#18261f", "#223128", "#34443a", "#86c9a2", "#edf4ef", "#a8b8ac", "#142019", "#102019"}},
        {"onyx", {"#090b0a", "#171a18", "#222723", "#343a35", "#9fd6b4", "#f0f3f0", "#aab4ad", "#111412", "#102019"}},
        {"tide", {"#101c28", "#182633", "#223443", "#35485a", "#8fbbe0", "#edf3f8", "#a8b6c4", "#14202b", "#10202c"}},
        {"ember", {"#231810", "#2c2118", "#392a1e", "#514031", "#dfaa73", "#f8eee4", "#c5b19e", "#281d15", "#2a1d11"}},
        {"plum", {"#151521", "#1c1d2a", "#262838", "#383a4b", "#8995d0", "#f0f1f7", "#aeb2c1", "#171824", "#171927"}},
        {"paper", {"#eef0ea", "#f8f9f5", "#e2e6dd", "#cfd5ca", "#23684a", "#242a24", "#687166", "#ffffff", "#ffffff"}}
    };
    const QString key = palettes.contains(requestedTheme) ? requestedTheme : QString("plum");
    const Palette p = palettes.value(key);
    themeName = key;
    QSettings().setValue("appearance/theme", key);

    const QString qss = QStringLiteral(R"(
        QMainWindow { background: %1; color: %2; font-family: "Segoe UI"; font-size: 14px; }
        QWidget { background: transparent; color: %2; }
        QWidget#appRoot { background: qlineargradient(x1:0,y1:0,x2:1,y2:1, stop:0 %1, stop:1 %3); }
        QFrame#navigation, QFrame#playerbar { background: %3; border: 1px solid %4; border-radius: 20px; }
        QLabel#brand { color: %2; font-size: 21px; font-weight: 700; padding: 8px 5px 16px; }
        QLabel#mutedLabel { color: %7; }
        QPushButton { color: %2; background: %8; border: 1px solid %4; border-radius: 20px; padding: 9px 15px; }
        QPushButton:hover { background: %3; border-color: %5; }
        QPushButton:checked { background: %5; color: %9; border-color: %5; }
        QPushButton#navButton { text-align: left; background: transparent; border-color: transparent; color: %7; padding-left: 14px; }
        QPushButton#navButton:hover { background: %8; border-color: %4; }
        QPushButton#navButton:checked { background: %8; color: %2; border-color: %4; }
        QPushButton#eqPreset { padding: 7px 16px; }
        QPushButton#eqReset { background: transparent; }
        QPushButton#transportButton { min-width: 42px; max-width: 42px; min-height: 42px; max-height: 42px; padding: 0; background: transparent; border-color: transparent; color: %7; font-size: 18px; }
        QPushButton#transportButton:hover, QPushButton#transportButton:checked { background: %8; border-color: %4; color: %2; }
        QPushButton#playButton { min-width: 54px; max-width: 54px; min-height: 54px; max-height: 54px; padding: 0; border-radius: 27px; background: %5; color: %9; border-color: %5; font-size: 20px; }
        QLineEdit, QListWidget, QTableWidget, QComboBox { color: %2; background: %6; border: 1px solid %4; border-radius: 14px; padding: 9px 12px; selection-background-color: %8; }
        QComboBox { min-height: 24px; padding-right: 30px; }
        QComboBox::drop-down { width: 30px; border: none; }
        QComboBox QAbstractItemView { color: %2; background: %3; border: 1px solid %4; selection-background-color: %8; padding: 5px; }
        QListWidget::item { padding: 10px; border-radius: 10px; }
        QListWidget::item:selected, QTableWidget::item:selected { color: %2; background: %8; }
        QTableWidget { gridline-color: %4; }
        QHeaderView::section { color: %7; background: %3; border: none; padding: 9px; }
        QGroupBox { color: %2; background: %3; border: 1px solid %4; border-radius: 18px; margin-top: 9px; padding: 14px; font-weight: 600; }
        QGroupBox::title { subcontrol-origin: margin; left: 16px; padding: 0 6px; }
        QSlider::groove:horizontal { height: 5px; background: %4; border-radius: 3px; }
        QSlider::sub-page:horizontal { background: %5; border-radius: 3px; }
        QSlider::handle:horizontal { width: 18px; margin: -7px 0; background: %5; border: 2px solid %3; border-radius: 10px; }
        QSlider#eqToggle::groove:horizontal { height: 24px; background: %8; border: 1px solid %4; border-radius: 12px; }
        QSlider#eqToggle::sub-page:horizontal { background: %5; border-radius: 12px; }
        QSlider#eqToggle::handle:horizontal { width: 18px; height: 18px; margin: 2px 0; background: %2; border: 1px solid %4; border-radius: 10px; }
        QScrollArea { background: transparent; border: none; }
        QScrollBar:vertical, QScrollBar:horizontal { background: transparent; width: 9px; height: 9px; margin: 2px; }
        QScrollBar::handle:vertical, QScrollBar::handle:horizontal { background: %4; border-radius: 4px; min-height: 24px; min-width: 24px; }
        QScrollBar::add-line, QScrollBar::sub-line { width: 0; height: 0; }
        QStatusBar { color: %7; background: transparent; border: none; }
        QMenu { color: %2; background: %3; border: 1px solid %4; border-radius: 12px; padding: 5px; }
        QMenu::item { padding: 9px 18px; border-radius: 8px; }
        QMenu::item:selected { background: %8; }
    )").arg(p.background, p.text, p.surface, p.border, p.accent, p.input, p.muted, p.raised, p.onAccent);
    setStyleSheet(qss);
    if (mini) mini->setColors(QColor(p.accent), QColor(p.text), QColor(p.muted), QColor(p.surface));
    if (themeSelect) {
        const QSignalBlocker blocker(themeSelect);
        themeSelect->setCurrentIndex(themeSelect->findData(key));
    }
}

void PlayerWindow::scanLibrary()
{
    if (scanWatcher->isRunning()) {
        statusBar()->showMessage("A full drive scan is already running.", 4000);
        return;
    }
    QStringList roots;
    auto *model = qobject_cast<QStandardItemModel *>(scanLocations->model());
    for (int i = 1; model && i < model->rowCount(); ++i) {
        const QStandardItem *item = model->item(i);
        if (item && item->checkState() == Qt::Checked) roots << item->data(Qt::UserRole).toString();
    }
    roots.removeDuplicates();
    if (roots.isEmpty()) {
        scanStatus->setText("Select at least one drive or folder to scan.");
        return;
    }
    scanRoots = roots;
    saveScanLocations();
    scanStatus->setText(QString("Scanning %1 selected location(s). Large drives can take several minutes.").arg(roots.size()));
    statusBar()->showMessage("Scanning selected drives and folders…");
    scanWatcher->setFuture(QtConcurrent::run([roots] { return scanAudioFiles(roots); }));
}

void PlayerWindow::refreshScanLocations()
{
    if (!scanLocations) return;
    auto *model = qobject_cast<QStandardItemModel *>(scanLocations->model());
    if (!model) return;
    const QSignalBlocker blocker(model);
    scanLocations->clear();
    auto *placeholder = new QStandardItem("Choose drives or folders…");
    placeholder->setFlags(Qt::ItemIsEnabled);
    model->appendRow(placeholder);
    QSet<QString> added;
    const auto append = [this, &added, model](const QString &path, const QString &label) {
        if (path.isEmpty() || added.contains(QDir::cleanPath(path))) return;
        const QString clean = QDir::cleanPath(path);
        added.insert(clean);
        auto *item = new QStandardItem(label);
        item->setFlags(Qt::ItemIsEnabled | Qt::ItemIsSelectable | Qt::ItemIsUserCheckable);
        item->setData(clean, Qt::UserRole);
        item->setToolTip(clean);
        item->setCheckState(scanRoots.contains(clean) ? Qt::Checked : Qt::Unchecked);
        model->appendRow(item);
    };

    for (const QStorageInfo &volume : QStorageInfo::mountedVolumes()) {
        if (!volume.isValid() || !volume.isReady() || volume.rootPath().isEmpty()) continue;
        const QString root = QDir::cleanPath(volume.rootPath());
        QString name = volume.displayName().trimmed();
        if (name.isEmpty()) name = root;
        append(root, QString("Drive: %1 (%2)").arg(name, root));
    }
    for (const auto location : {QStandardPaths::MusicLocation, QStandardPaths::DownloadLocation,
                                QStandardPaths::DocumentsLocation, QStandardPaths::DesktopLocation,
                                QStandardPaths::MoviesLocation}) {
        const QString path = QStandardPaths::writableLocation(location);
        if (QFileInfo(path).isDir()) append(path, QString("Folder: %1 (%2)").arg(QFileInfo(path).fileName(), QDir::toNativeSeparators(path)));
    }
    for (const QString &path : folders) append(path, QString("Folder: %1 (%2)").arg(QFileInfo(path).fileName(), QDir::toNativeSeparators(path)));
    scanLocations->setCurrentIndex(0);
    updateScanLocationsLabel();
}

void PlayerWindow::saveScanLocations()
{
    if (!scanLocations) return;
    scanRoots.clear();
    auto *model = qobject_cast<QStandardItemModel *>(scanLocations->model());
    for (int i = 1; model && i < model->rowCount(); ++i) {
        const auto *item = model->item(i);
        if (item && item->checkState() == Qt::Checked) scanRoots << item->data(Qt::UserRole).toString();
    }
    QSettings().setValue("library/folders", folders);
    QSettings().setValue("library/selectedRoots", scanRoots);
}

void PlayerWindow::updateScanLocationsLabel()
{
    if (!scanLocations) return;
    const int count = scanRoots.size();
    scanLocations->setEditText(count == 0 ? "Choose drives or folders…"
                                          : QString("%1 location%2 selected").arg(count).arg(count == 1 ? "" : "s"));
}

void PlayerWindow::applyEqPreset(const QString &preset)
{
    if (preset.isEmpty()) return;
    QVector<double> gains(5, 0.0);
    if (preset == "Bass boost") gains = {6, 4, 0, -1, 2};
    else if (preset == "Treble boost") gains = {0, -1, 0, 4, 5};
    else if (preset == "Vocal") gains = {-2, 1, 3, 2, -1};
    else if (preset == "Rock") gains = {4, 2, -1, 2, 4};
    else if (preset == "Pop") gains = {-1, 2, 4, 2, -1};
    else if (preset == "Jazz") gains = {3, 1, -1, 1, 3};
    else if (preset == "Classical") gains = {2, 1, 0, 1, 2};
    else if (preset == "Electronic") gains = {5, 3, 0, 2, 4};
    else if (preset == "Hip hop") gains = {5, 4, 1, 3, 1};
    eqGains = gains;
    eqPresetName = preset;
    for (int i = 0; i < eqSliders.size(); ++i) {
        const QSignalBlocker sliderBlocker(eqSliders[i]);
        eqSliders[i]->setValue(qRound(eqGains[i]));
        eqGainLabels[i]->setText(QString::number(qRound(eqGains[i])) + " dB");
    }
    for (auto *presetButton : eqPresetButtons) presetButton->setChecked(presetButton->text() == preset);
    QVariantList saved; for (double g : eqGains) saved << g;
    QSettings().setValue("equalizer/preset", preset);
    QSettings().setValue("equalizer/gains", saved);
}

void PlayerWindow::refreshScannedTracks()
{
    if (!scannedTracks) return;
    const QSignalBlocker blocker(scannedTracks);
    scannedTracks->clear();
    for (const Track &track : libraryTracks)
        scannedTracks->addItem(track.title, track.path);
    if (scannedTracks->count() > 0) scannedPath->setText(scannedTracks->currentData(Qt::UserRole).toString());
    else scannedPath->setText("No audio files found on the mounted drives and selected folders.");
}

void PlayerWindow::addFiles(const QStringList &paths, bool playFirst)
{
    const int firstAdded = libraryTracks.size();
    for (const QString &path : paths) {
        const QString normalized = QFileInfo(path).absoluteFilePath();
        if (!QFileInfo(normalized).isFile() || !audioExtensions.contains(QFileInfo(normalized).suffix().toLower())) continue;
        bool exists = false; for (const auto &t : libraryTracks) if (t.path == normalized) { exists = true; break; }
        if (!exists) libraryTracks.push_back({normalized, displayName(normalized), QString(), false});
    }
    refreshTracks();
    refreshScannedTracks();
    if (playFirst && libraryTracks.size() > firstAdded) {
        queue = libraryTracks;
        playIndex(firstAdded);
    }
}

void PlayerWindow::refreshTracks()
{
    if (!songs) return;
    songs->clear();
    for (int i = 0; i < libraryTracks.size(); ++i) {
        auto *item = new QListWidgetItem(libraryTracks[i].title, songs); item->setToolTip(libraryTracks[i].path); item->setData(Qt::UserRole, i);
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
    songIndex = index;
    if (shuffleEnabled) {
        ensureShuffleOrder();
        shuffleCursor = shuffleOrder.indexOf(index);
    }
    playCurrent();
}

void PlayerWindow::playCurrent()
{
    if (songIndex < 0 || songIndex >= queue.size()) return;
    const auto track = queue[songIndex];
    coverArt = QImage();
    if (!track.radio) loadFolderCover(track.path);
    else coverFromFolder.clear();
    nowTitle->setText(track.title); nowArtist->setText(track.radio ? "Internet radio" : (track.artist.isEmpty() ? QFileInfo(track.path).absolutePath() : track.artist));
    player->setSource(track.radio ? QUrl(track.path) : QUrl::fromLocalFile(track.path));
    player->play(); updatePlaybackUi();
}

void PlayerWindow::updatePlaybackUi()
{
    if (auto *play = findChild<QPushButton *>("playButton"))
        play->setText(player->playbackState() == QMediaPlayer::PlayingState ? "Ⅱ" : "▶");
    if (songIndex >= 0 && songIndex < queue.size() && !queue[songIndex].radio) {
        const auto metadata = player->metaData();
        const QString title = metadata.stringValue(QMediaMetaData::Title);
        const QString artist = metadata.stringValue(QMediaMetaData::ContributingArtist);
        if (!title.isEmpty()) nowTitle->setText(title);
        if (!artist.isEmpty()) nowArtist->setText(artist);
    }
    if (player->playbackState() == QMediaPlayer::PlayingState) statusBar()->showMessage("Playing");
    else if (songIndex >= 0) statusBar()->showMessage("Playback paused");
    updateTaskbarControls();
    updateMiniPlayerUi();
}

void PlayerWindow::updateMiniPlayerUi()
{
    const bool hasTrack = songIndex >= 0 && songIndex < queue.size() && !player->source().isEmpty();
    // The title bar text is what Windows shows above the taskbar preview.
    const QString artist = hasTrack ? player->metaData().stringValue(QMediaMetaData::ContributingArtist) : QString();
    setWindowTitle(!hasTrack ? QString("mousiki") : artist.isEmpty() ? nowTitle->text() : artist + " - " + nowTitle->text());
    if (!mini) return;
    QImage cover = coverArt;
    if (cover.isNull() && hasTrack && !coverFromFolder.isEmpty()) cover = coverArt = QImage(coverFromFolder);
    if (mini->property("coverKey").toLongLong() != cover.cacheKey() || mini->title() != nowTitle->text() || mini->property("artist").toString() != nowArtist->text()) {
        mini->setTrack(nowTitle->text(), nowArtist->text(), cover);
        mini->setProperty("coverKey", cover.cacheKey());
        mini->setProperty("artist", nowArtist->text());
    }
    mini->setActive(songIndex >= 0 && songIndex < queue.size());
    mini->setDuration(player->duration());
    mini->setPosition(player->position());
    mini->setPlaying(player->playbackState() == QMediaPlayer::PlayingState);
    mini->setMuted(audio->isMuted());
    mini->setShuffle(shuffleEnabled);
    mini->setRepeatMode(repeatMode);
    mini->setLiked(songIndex >= 0 && songIndex < queue.size() && favoritePaths.contains(trackKey(queue[songIndex])));
    if (repeatButton) {
        repeatButton->setChecked(repeatMode != 0);
        repeatButton->setToolTip(QStringList{"Repeat off", "Repeat all", "Repeat one"}[repeatMode]);
    }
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
    updateMiniPlayerUi(); updateTaskbarControls();
}

void PlayerWindow::playNext()
{
    if (shuffleEnabled) {
        ensureShuffleOrder();
        if (shuffleOrder.isEmpty()) return;
        if (shuffleCursor < 0) { playIndex(shuffleOrder.first()); return; }
        if (shuffleCursor + 1 < shuffleOrder.size()) { playIndex(shuffleOrder[shuffleCursor + 1]); return; }
        if (repeatMode == 1) {
            rebuildShuffleOrder(songIndex);
            if (shuffleOrder.size() > 1) playIndex(shuffleOrder[1]);
            else if (!shuffleOrder.isEmpty()) playIndex(shuffleOrder.first());
        } else updatePlaybackUi();
        return;
    }
    if (songIndex + 1 < queue.size()) playIndex(songIndex + 1);
    else if (repeatMode == 1 && !queue.isEmpty()) playIndex(0);
}

void PlayerWindow::playPrevious()
{
    if (shuffleEnabled) {
        ensureShuffleOrder();
        if (shuffleCursor > 0) { playIndex(shuffleOrder[shuffleCursor - 1]); return; }
        if (songIndex >= 0 && songIndex < queue.size()) playIndex(songIndex);
        return;
    }
    playIndex(qMax(0, songIndex - 1));
}

void PlayerWindow::rebuildShuffleOrder(int firstIndex)
{
    shuffleOrder.clear();
    shuffleQueueKeys.clear();
    QVector<int> remaining;
    remaining.reserve(queue.size());
    for (int i = 0; i < queue.size(); ++i) {
        shuffleQueueKeys << trackKey(queue[i]);
        if (i != firstIndex) remaining.push_back(i);
    }
    std::shuffle(remaining.begin(), remaining.end(), *QRandomGenerator::global());
    if (firstIndex >= 0 && firstIndex < queue.size()) {
        shuffleOrder.push_back(firstIndex);
        shuffleCursor = 0;
    } else {
        shuffleCursor = -1;
    }
    shuffleOrder += remaining;
}

void PlayerWindow::ensureShuffleOrder()
{
    QStringList currentKeys;
    currentKeys.reserve(queue.size());
    for (const Track &track : queue) currentKeys << trackKey(track);
    if (currentKeys != shuffleQueueKeys || shuffleOrder.size() != queue.size())
        rebuildShuffleOrder(songIndex);
    if (songIndex >= 0) {
        const int position = shuffleOrder.indexOf(songIndex);
        if (position >= 0) shuffleCursor = position;
    }
}

void PlayerWindow::toggleShuffle()
{
    shuffleEnabled = !shuffleEnabled;
    if (shuffleEnabled) rebuildShuffleOrder(songIndex);
    else {
        shuffleOrder.clear();
        shuffleQueueKeys.clear();
        shuffleCursor = -1;
    }
    updateMiniPlayerUi();
    updateTaskbarControls();
}

void PlayerWindow::cycleRepeat()
{
    repeatMode = (repeatMode + 1) % 3;
    updateMiniPlayerUi();
    updateTaskbarControls();
}

void PlayerWindow::toggleFavorite(const Track &track)
{
    const QString key = trackKey(track);
    if (favoritePaths.contains(key)) favoritePaths.remove(key); else favoritePaths.insert(key);
    QStringList persisted = favoritePaths.values(); std::sort(persisted.begin(), persisted.end()); QSettings().setValue("favorites", persisted); refreshFavorites();
    updateMiniPlayerUi(); updateTaskbarControls();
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
    if (mini) mini->hide();
    event->accept();
}

