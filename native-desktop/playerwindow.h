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
#include <QImage>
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
class QWidget;
class MiniPlayer;
#ifdef Q_OS_WIN
namespace winthumb { class ThumbBar; }
#endif

class PlayerWindow final : public QMainWindow {
    Q_OBJECT
public:
    explicit PlayerWindow(QWidget *parent = nullptr);
    ~PlayerWindow() override;

protected:
    void closeEvent(QCloseEvent *event) override;
    bool nativeEvent(const QByteArray &eventType, void *message, qintptr *result) override;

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
    QComboBox *scanLocations;
    QStackedWidget *pages;
    QComboBox *scannedTracks;
    QLabel *scanStatus;
    QLabel *scannedPath;
    QLabel *nowTitle;
    QLabel *nowArtist;
    MiniPlayer *mini = nullptr;   // has no parent, so it stays on screen when the main window is minimised
    QLabel *timerStatus;
    QSlider *seek;
    QSlider *volume;
    QLineEdit *radioSearch;
    QFutureWatcher<QStringList> *scanWatcher;
    QVector<QPushButton *> eqPresetButtons;
    QPushButton *repeatButton = nullptr;
    QVector<QLabel *> eqGainLabels;
    QString eqPresetName = "Flat";
    QVector<QSlider *> eqSliders;
    QVector<double> eqGains;
    QComboBox *themeSelect = nullptr;
    QString themeName = "plum";
    bool eqEnabled = false;
    bool autoScan = true;
    QSet<QString> favoritePaths;
    QHash<QString, QStringList> playlistPaths;
    QVector<Track> queue;
    QVector<Track> libraryTracks;
    QVector<int> shuffleOrder;
    QStringList shuffleQueueKeys;
    QStringList folders;
    QStringList scanRoots;
    QString currentPage = "Library";
    QStringList currentSources;
    bool updatingSeek = false;
    bool fadeOut = false;
    bool shuffleEnabled = false;
    int songIndex = -1;
    int repeatMode = 0;
    int shuffleCursor = -1;
    qint64 sleepDeadline = 0;
    qint64 fadeStarted = 0;
    int fadeDuration = 0;
    QStringList timerSongIds;
    QImage coverArt;
    QString coverFromFolder;   // cover.jpg next to the song, for files without embedded art
#ifdef Q_OS_WIN
    winthumb::ThumbBar *thumbBar = nullptr;
#endif

    void buildUi();
    void buildMiniPlayer();
    QWidget *buildLibraryPage();
    QWidget *buildRadioPage();
    QWidget *buildFavoritesPage();
    QWidget *buildSettingsPage();
    void scanLibrary();
    void refreshScannedTracks();
    void refreshScanLocations();
    void saveScanLocations();
    void updateScanLocationsLabel();
    void applyEqPreset(const QString &preset);
    void applyTheme(const QString &theme);
    void addFiles(const QStringList &paths, bool playFirst = false);
    void refreshTracks();
    void refreshFavorites();
    void refreshPlaylists();
    void playIndex(int index);
    void playCurrent();
    void playPrevious();
    void updatePlaybackUi();
    void updateMiniPlayerUi();
    void showMiniPlayer();
    void loadFolderCover(const QString &songPath);
    void toggleCurrentFavorite();
    void copySongName();
    void updateTaskbarControls();
    void updateSleepUi();
    void setSleepMinutes(int minutes);
    void setSleepAfterTrack();
    void stopForTimer();
    void playNext();
    void toggleShuffle();
    void rebuildShuffleOrder(int firstIndex);
    void ensureShuffleOrder();
    void cycleRepeat();
    void toggleFavorite(const Track &track);
    void createPlaylist();
    void addCurrentToPlaylist();
    QString trackKey(const Track &track) const;
    static QString displayName(const QString &path);
};

