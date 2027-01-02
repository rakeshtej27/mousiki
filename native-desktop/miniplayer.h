#pragma once

#include <QImage>
#include <QPixmap>
#include <QRect>
#include <QWidget>

class QVariantAnimation;

// A small always-on-top player that can be dragged anywhere and resized. It only shows the state it is given and
// reports what the listener asked for; PlayerWindow does the actual playing. The controls fade in when the pointer
// is over the window, like the mini players of other music apps.
class MiniPlayer final : public QWidget {
    Q_OBJECT
public:
    enum class Part { None, Close, Mute, Previous, PlayPause, Next, Repeat, Like, Seek, Grip, Shuffle, Share, Options };

    explicit MiniPlayer(QWidget *parent = nullptr);

    void setTrack(const QString &title, const QString &artist, const QImage &cover);
    void setPlaying(bool playing);
    void setPosition(qint64 ms);
    void setDuration(qint64 ms);
    void setLiked(bool liked);
    void setMuted(bool muted);
    void setRepeatMode(int mode);   // 0 off, 1 all, 2 one
    void setShuffle(bool on);
    void setColors(const QColor &accent, const QColor &text, const QColor &muted, const QColor &surface);  // from the app theme
    bool keepsOnTop() const { return windowFlags() & Qt::WindowStaysOnTopHint; }
    void setKeepOnTop(bool on);
    void setActive(bool hasTrack);  // false: nothing is loaded, so the playback controls do nothing

    Part partAt(const QPoint &point) const;
    QRect rectOf(Part part) const;
    qreal hoverAmount() const;      // 0 = controls hidden, 1 = fully shown
    QString title() const { return titleText; }
    static QString formatTime(qint64 ms);

signals:
    void previousRequested();
    void playPauseRequested();
    void nextRequested();
    void repeatRequested();
    void muteRequested();
    void likeRequested();
    void seekRequested(qint64 ms);
    void closeRequested();
    void shuffleRequested();
    void shareRequested();
    void mainWindowRequested();

protected:
    void paintEvent(QPaintEvent *event) override;
    void mousePressEvent(QMouseEvent *event) override;
    void mouseMoveEvent(QMouseEvent *event) override;
    void mouseReleaseEvent(QMouseEvent *event) override;
    void enterEvent(QEnterEvent *event) override;
    void leaveEvent(QEvent *event) override;
    void keyPressEvent(QKeyEvent *event) override;
    void focusInEvent(QFocusEvent *event) override;
    void focusOutEvent(QFocusEvent *event) override;
    bool event(QEvent *event) override;

private:
    struct Layout { QRect options, close, art, mute, shuffle, previous, play, next, repeat, share, time, bar, barHit, title, artist, like, grip; };
    void showOptions();
    Layout layout() const;
    QString tipFor(Part part) const;
    Qt::Edges edgesAt(const QPoint &point) const;
    qint64 positionAt(int x) const;
    void fadeTo(qreal target);

    QString titleText, artistText;
    QImage coverImage;
    QPixmap backdrop;       // the cover, blurred, behind everything
    QPixmap artPixmap;      // the cover at the size it is drawn
    QSize artPixmapSize;
    qreal artPixmapRatio = 0;
    bool playing = false, liked = false, muted = false, active = false;
    int repeatMode = 0;
    qint64 position = 0, duration = 0;
    qint64 dragPosition = -1;   // while the seek bar is being dragged
    Part hot = Part::None;      // under the pointer
    Part pressed = Part::None;
    bool inside = false;
    bool shuffle = false;
    QColor accent{0x86, 0xd6, 0x9a}, textColor{0xed, 0xf3, 0xef}, mutedColor{0xa9, 0xb8, 0xac}, surface{0x1a, 0x22, 0x1d};
    QVariantAnimation *fade;
};
