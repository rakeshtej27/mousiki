#pragma once

#include <QMainWindow>
#include <QMediaPlayer>
#include <QAudioOutput>
#include <QTimer>
#include <QNetworkAccessManager>
#include <QFutureWatcher>
#include <QJsonArray>
#include <QSet>
#include <QHash>
#include <QVector>
#include <QStringList>

class QListWidget;
class QLabel;
class QSlider;
class QLineEdit;
class QStackedWidget;
class QPushButton;
class QCloseEvent;
class QComboBox;

class PlayerWindow final : public QMainWindow {
    Q_OBJECT
public:
    explicit PlayerWindow(QWidget *parent = nullptr);

protected:
    void closeEvent(QCloseEvent *event) override;

private:
    struct Track { QString path; QString title; QString artist; bool radio = false; };
    QMediaPlayer *player;
    QAudioOutput *audio;
    QTimer *sleepTimer;
    QTimer *fadeTimer;
    QNetworkAccessManager *network;
    QListWidget *songs;
    QListWidget *radioStations;
    QListWidget *favorites;
    QListWidget *playlists;
    QStackedWidget *pages;
    QComboBox *scannedTracks;
    QLabel *scanStatus;
    QLabel *scannedPath;
    QLabel *nowTitle;
    QLabel *nowArtist;
    QLabel *timerStatus;
    QSlider *seek;
    QSlider *volume;
    QLineEdit *radioSearch;
    QFutureWatcher<QStringList> *scanWatcher;
    QSet<QString> favoritePaths;
    QHash<QString, QStringList> playlistPaths;
    QVector<Track> queue;
    QVector<Track> libraryTracks;
    QStringList folders;
    QString currentPage = "Library";
    QStringList currentSources;
    bool updatingSeek = false;
    bool fadeOut = false;
    int songIndex = -1;
    int repeatMode = 0;
    qint64 sleepDeadline = 0;
    qint64 fadeStarted = 0;
    int fadeDuration = 0;
    QStringList timerSongIds;

    void buildUi();
    QWidget *buildLibraryPage();
    QWidget *buildRadioPage();
    QWidget *buildFavoritesPage();
    QWidget *buildSettingsPage();
    void scanLibrary();
    void refreshScannedTracks();
    void addFiles(const QStringList &paths, bool playFirst = false);
    void refreshTracks();
    void refreshFavorites();
    void refreshPlaylists();
    void playIndex(int index);
    void playCurrent();
    void updatePlaybackUi();
    void updateSleepUi();
    void setSleepMinutes(int minutes);
    void setSleepAfterTrack();
    void stopForTimer();
    void playNext();
    void toggleFavorite(const Track &track);
    void createPlaylist();
    void addCurrentToPlaylist();
    QString trackKey(const Track &track) const;
    static QString displayName(const QString &path);
};

