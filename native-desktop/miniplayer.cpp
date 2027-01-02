#include "miniplayer.h"

#include "glyphs.h"

#include <QApplication>
#include <QEnterEvent>
#include <QFontMetrics>
#include <QHelpEvent>
#include <QKeyEvent>
#include <QLinearGradient>
#include <QMenu>
#include <QMouseEvent>
#include <QPainter>
#include <QPainterPath>
#include <QToolTip>
#include <QVariantAnimation>
#include <QWindow>

namespace {
const int margin = 14;
const int edge = 6;   // how close to the border a drag starts a resize

QPixmap blurred(const QImage &cover)
{
    // Two small, smooth steps are enough to turn a cover into soft colour; no filter needed.
    QImage small = cover.scaled(16, 16, Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
    small = small.scaled(64, 64, Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
    return QPixmap::fromImage(small);
}
}  // namespace

MiniPlayer::MiniPlayer(QWidget *parent)
    : QWidget(parent, Qt::Tool | Qt::FramelessWindowHint | Qt::WindowStaysOnTopHint | Qt::NoDropShadowWindowHint),
      fade(new QVariantAnimation(this))
{
    setObjectName("miniPlayer");
    setWindowTitle("mousiki mini player");
    setAttribute(Qt::WA_TranslucentBackground);
    setAttribute(Qt::WA_QuitOnClose, false);
    setMouseTracking(true);
    setFocusPolicy(Qt::StrongFocus);
    setMinimumSize(250, 300);
    resize(320, 360);
    fade->setDuration(160);
    fade->setEasingCurve(QEasingCurve::OutCubic);
    fade->setStartValue(0.0);
    fade->setEndValue(0.0);
    connect(fade, &QVariantAnimation::valueChanged, this, [this] { update(); });
}

void MiniPlayer::setTrack(const QString &title, const QString &artist, const QImage &cover)
{
    titleText = title; artistText = artist; coverImage = cover;
    backdrop = cover.isNull() ? QPixmap() : blurred(cover);
    artPixmapSize = QSize();   // redrawn at the next paint
    update();
}
void MiniPlayer::setShuffle(bool on) { if (shuffle != on) { shuffle = on; update(); } }
void MiniPlayer::setColors(const QColor &a, const QColor &t, const QColor &m, const QColor &s) { accent = a; textColor = t; mutedColor = m; surface = s; update(); }
void MiniPlayer::setKeepOnTop(bool on)
{
    if (on == keepsOnTop()) return;
    const bool wasVisible = isVisible();
    const QPoint where = pos();
    setWindowFlag(Qt::WindowStaysOnTopHint, on);   // this hides the window, so show it again
    move(where);
    if (wasVisible) show();
}
void MiniPlayer::showOptions()
{
    QMenu menu(this);
    menu.setStyleSheet(QString("QMenu { background: %1; color: %2; border: 1px solid %3; padding: 4px; } QMenu::item { padding: 6px 22px; } QMenu::item:selected { background: rgba(127,127,127,60); }")
                           .arg(surface.name(), textColor.name(), mutedColor.name()));
    QAction *top = menu.addAction("Keep on top");
    top->setCheckable(true); top->setChecked(keepsOnTop());
    connect(top, &QAction::toggled, this, [this](bool on) { setKeepOnTop(on); });
    connect(menu.addAction("Show main window"), &QAction::triggered, this, &MiniPlayer::mainWindowRequested);
    menu.exec(mapToGlobal(layout().options.bottomLeft()));
    hot = Part::None; update();
}
void MiniPlayer::setPlaying(bool value) { if (playing != value) { playing = value; update(); } }
void MiniPlayer::setPosition(qint64 ms) { if (position != ms) { position = ms; if (dragPosition < 0) update(layout().time.united(layout().bar).adjusted(-4, -8, 4, 8)); } }
void MiniPlayer::setDuration(qint64 ms) { if (duration != ms) { duration = ms; update(); } }
void MiniPlayer::setLiked(bool value) { if (liked != value) { liked = value; update(); } }
void MiniPlayer::setMuted(bool value) { if (muted != value) { muted = value; update(); } }
void MiniPlayer::setRepeatMode(int mode) { if (repeatMode != mode) { repeatMode = mode; update(); } }
void MiniPlayer::setActive(bool value) { if (active != value) { active = value; update(); } }

QString MiniPlayer::formatTime(qint64 ms)
{
    const qint64 seconds = qMax<qint64>(0, ms / 1000);
    return QString("%1:%2").arg(seconds / 60).arg(seconds % 60, 2, 10, QChar('0'));
}

qreal MiniPlayer::hoverAmount() const
{
    const bool forced = pressed == Part::Seek || hasFocus();
    return forced ? 1.0 : fade->currentValue().toReal();
}

void MiniPlayer::fadeTo(qreal target)
{
    fade->stop();
    fade->setStartValue(fade->currentValue().toReal());
    fade->setEndValue(target);
    fade->start();
}

MiniPlayer::Layout MiniPlayer::layout() const
{
    Layout l;
    const int w = width(), h = height();
    const int top = 34, timeH = 14, barH = 6, seekBlock = timeH + barH + 14, textBlock = 52;
    l.close = QRect(w - margin - 22, 8, 22, 22);
    l.options = QRect(margin, 8, 22, 22);
    const int side = qMax(64, qMin(w - 2 * margin, h - top - seekBlock - textBlock - 8));
    l.art = QRect((w - side) / 2, top, side, side);
    l.time = QRect(margin, l.art.bottom() + 10, w - 2 * margin, timeH);
    l.bar = QRect(margin, l.time.bottom() + 5, w - 2 * margin, barH);
    l.barHit = l.bar.adjusted(0, -8, 0, 8);
    const int like = 28;
    l.title = QRect(margin, h - margin - 46, w - 2 * margin - like - 10, 26);
    l.artist = QRect(margin, l.title.bottom() + 1, l.title.width(), 18);
    l.like = QRect(w - margin - like, l.title.top() + 9, like, like);
    l.grip = QRect(w - 16, h - 16, 14, 14);
    // Seven controls in a row over the cover; they shrink and pack so they always fit the window.
    const int wide = w - 2 * 8;
    const int small = qMin(32, (wide - 46) / 6), big = qMin(52, small + 20);
    const int gap = qBound(0, (wide - 6 * small - big) / 6, 10);
    int x = (w - (6 * small + big + 6 * gap)) / 2;
    const int cy = l.art.center().y();
    auto slot = [&](int size) { QRect r(x, cy - size / 2, size, size); x += size + gap; return r; };
    l.mute = slot(small); l.shuffle = slot(small); l.previous = slot(small); l.play = slot(big); l.next = slot(small); l.repeat = slot(small); l.share = slot(small);
    return l;
}

QRect MiniPlayer::rectOf(Part part) const
{
    const Layout l = layout();
    switch (part) {
    case Part::Close: return l.close;
    case Part::Mute: return l.mute;
    case Part::Previous: return l.previous;
    case Part::PlayPause: return l.play;
    case Part::Next: return l.next;
    case Part::Repeat: return l.repeat;
    case Part::Like: return l.like;
    case Part::Seek: return l.barHit;
    case Part::Grip: return l.grip;
    case Part::Shuffle: return l.shuffle;
    case Part::Share: return l.share;
    case Part::Options: return l.options;
    case Part::None: break;
    }
    return {};
}

MiniPlayer::Part MiniPlayer::partAt(const QPoint &point) const
{
    for (Part part : {Part::Options, Part::Shuffle, Part::Share, Part::Close, Part::Like, Part::Grip, Part::PlayPause, Part::Mute, Part::Previous, Part::Next, Part::Repeat, Part::Seek})
        if (rectOf(part).contains(point)) return part;
    return Part::None;
}

QString MiniPlayer::tipFor(Part part) const
{
    switch (part) {
    case Part::Close: return "Close mini player";
    case Part::Mute: return muted ? "Unmute" : "Mute";
    case Part::Previous: return "Previous";
    case Part::PlayPause: return playing ? "Pause" : "Play";
    case Part::Next: return "Next";
    case Part::Repeat: return QStringList{"Repeat off", "Repeat all", "Repeat one"}.value(repeatMode);
    case Part::Like: return liked ? "Remove from favorites" : "Add to favorites";
    case Part::Seek: return "Seek";
    case Part::Shuffle: return shuffle ? "Shuffle on" : "Shuffle off";
    case Part::Share: return "Copy song name";
    case Part::Options: return "Mini player options";
    default: return {};
    }
}

Qt::Edges MiniPlayer::edgesAt(const QPoint &p) const
{
    Qt::Edges edges;
    if (p.x() < edge) edges |= Qt::LeftEdge;
    if (p.x() >= width() - edge) edges |= Qt::RightEdge;
    if (p.y() < edge) edges |= Qt::TopEdge;
    if (p.y() >= height() - edge) edges |= Qt::BottomEdge;
    return edges;
}

qint64 MiniPlayer::positionAt(int x) const
{
    const Layout l = layout();
    const qreal ratio = qBound<qreal>(0.0, static_cast<qreal>(x - l.bar.left()) / qMax(1, l.bar.width()), 1.0);
    return static_cast<qint64>(ratio * duration);
}

void MiniPlayer::paintEvent(QPaintEvent *)
{
    QPainter p(this);
    p.setRenderHints(QPainter::Antialiasing | QPainter::SmoothPixmapTransform | QPainter::TextAntialiasing);
    const Layout l = layout();
    const qreal hover = hoverAmount();
    const QRectF body = QRectF(rect()).adjusted(0.5, 0.5, -0.5, -0.5);
    QPainterPath shape; shape.addRoundedRect(body, 16, 16);

    // Glass: the cover, blurred and darkened, so the window takes its tint from the song.
    p.save();
    p.setClipPath(shape);
    if (backdrop.isNull()) {
        QLinearGradient g(0, 0, 0, height()); g.setColorAt(0, surface.lighter(125)); g.setColorAt(1, surface.darker(130));
        p.fillRect(rect(), g);
    } else {
        p.drawPixmap(rect(), backdrop);
        QColor tint = surface.darker(220); tint.setAlpha(165);
        p.fillRect(rect(), tint);
    }
    QLinearGradient sheen(0, 0, 0, height() * 0.5); sheen.setColorAt(0, QColor(255, 255, 255, 34)); sheen.setColorAt(1, QColor(255, 255, 255, 0));
    p.fillRect(QRect(0, 0, width(), height() / 2), sheen);
    p.restore();

    // The cover.
    const qreal ratio = devicePixelRatioF();
    if (artPixmapSize != l.art.size() || artPixmapRatio != ratio) {
        QPixmap pixmap(l.art.size() * ratio); pixmap.setDevicePixelRatio(ratio); pixmap.fill(Qt::transparent);
        QPainter a(&pixmap); a.setRenderHints(QPainter::Antialiasing | QPainter::SmoothPixmapTransform);
        QPainterPath rounded; rounded.addRoundedRect(QRectF(QPointF(0, 0), QSizeF(l.art.size())), 11, 11);
        a.setClipPath(rounded);
        if (coverImage.isNull()) {
            QLinearGradient g(0, 0, l.art.width(), l.art.height()); g.setColorAt(0, QColor(0x2c, 0x3d, 0x32)); g.setColorAt(1, QColor(0x17, 0x20, 0x1a));
            a.fillRect(QRect(QPoint(0, 0), l.art.size()), g);
            QFont f = font(); f.setPixelSize(l.art.height() / 3); a.setFont(f); a.setPen(QColor(255, 255, 255, 60));
            a.drawText(QRect(QPoint(0, 0), l.art.size()), Qt::AlignCenter, QString(QChar(0x266B)));
        } else {
            const QImage scaled = coverImage.scaled(l.art.size() * ratio, Qt::KeepAspectRatioByExpanding, Qt::SmoothTransformation);
            a.drawImage(QRectF(QPointF(0, 0), QSizeF(l.art.size())), scaled, QRectF((scaled.width() - l.art.width() * ratio) / 2, (scaled.height() - l.art.height() * ratio) / 2, l.art.width() * ratio, l.art.height() * ratio));
        }
        a.end();
        artPixmap = pixmap; artPixmapSize = l.art.size(); artPixmapRatio = ratio;
    }
    p.drawPixmap(l.art.topLeft(), artPixmap);
    if (hover > 0) { QPainterPath r; r.addRoundedRect(QRectF(l.art), 11, 11); p.fillPath(r, QColor(6, 9, 7, static_cast<int>(150 * hover))); }

    auto glyph = [&](const QRect &r, glyphs::Kind kind, const QColor &color, int size, qreal alpha = 1.0) {
        QColor c = color; c.setAlphaF(c.alphaF() * alpha);
        p.drawImage(QRect(r.center().x() - size / 2, r.center().y() - size / 2, size, size), glyphs::render(kind, size, c, ratio));
    };
    const qreal usable = active ? 1.0 : 0.38;

    // Controls over the cover (fade in on hover).
    if (hover > 0.01) {
        auto halo = [&](const QRect &r, Part part) {
            if (hot != part || !active) return;
            p.setPen(Qt::NoPen); p.setBrush(QColor(255, 255, 255, static_cast<int>(40 * hover))); p.drawEllipse(r);
        };
        halo(l.shuffle, Part::Shuffle); halo(l.share, Part::Share);
        halo(l.previous, Part::Previous); halo(l.next, Part::Next); halo(l.repeat, Part::Repeat);
        if (hot == Part::Mute) { p.setPen(Qt::NoPen); p.setBrush(QColor(255, 255, 255, static_cast<int>(40 * hover))); p.drawEllipse(l.mute); }
        glyph(l.mute, muted ? glyphs::Kind::Muted : glyphs::Kind::Volume, textColor, 22, hover);
        auto dot = [&](const QRect &r) { QColor c = accent; c.setAlphaF(hover); p.setPen(Qt::NoPen); p.setBrush(c); p.drawEllipse(QPointF(r.center().x() + 0.5, r.center().y() + 15), 2.2, 2.2); };
        glyph(l.shuffle, glyphs::Kind::Shuffle, shuffle ? accent : textColor, 22, hover * usable);
        glyph(l.share, glyphs::Kind::Share, textColor, 22, hover * usable);
        if (shuffle) dot(l.shuffle);
        if (repeatMode) dot(l.repeat);
        glyph(l.previous, glyphs::Kind::Previous, textColor, 22, hover * usable);
        glyph(l.next, glyphs::Kind::Next, textColor, 22, hover * usable);
        glyph(l.repeat, repeatMode == 2 ? glyphs::Kind::RepeatOne : glyphs::Kind::Repeat, repeatMode ? accent : textColor, 22, hover * usable);
        const QRect big = hot == Part::PlayPause && active ? l.play.adjusted(-2, -2, 2, 2) : l.play;
        p.setPen(Qt::NoPen); p.setBrush(QColor(255, 255, 255, static_cast<int>(255 * hover * (active ? 1.0 : 0.5)))); p.drawEllipse(big);
        glyph(big, playing ? glyphs::Kind::Pause : glyphs::Kind::Play, QColor(14, 20, 16), 26, hover);
    }

    // Time and seek bar (space is always kept, so nothing moves when they appear).
    if (hover > 0.01) {
        const qint64 shownPosition = dragPosition >= 0 ? dragPosition : position;
        QFont small = font(); small.setPixelSize(11); p.setFont(small);
        p.setPen(QColor(mutedColor.red(), mutedColor.green(), mutedColor.blue(), static_cast<int>(255 * hover)));
        p.drawText(l.time, Qt::AlignLeft | Qt::AlignVCenter, formatTime(shownPosition));
        p.drawText(l.time, Qt::AlignRight | Qt::AlignVCenter, formatTime(duration));
        p.setPen(Qt::NoPen);
        p.setBrush(QColor(255, 255, 255, static_cast<int>(56 * hover))); p.drawRoundedRect(l.bar, 3, 3);
        const int filled = duration > 0 ? static_cast<int>(static_cast<qreal>(l.bar.width()) * qBound<qreal>(0, static_cast<qreal>(shownPosition) / duration, 1)) : 0;
        QColor fill = accent; fill.setAlphaF(hover);
        p.setBrush(fill); p.drawRoundedRect(QRect(l.bar.left(), l.bar.top(), filled, l.bar.height()), 3, 3);
        if (pressed == Part::Seek || hot == Part::Seek) { p.setBrush(QColor(0xb2, 0xf1, 0xbf)); p.drawEllipse(QPoint(l.bar.left() + filled, l.bar.center().y()), 6, 6); }
    }

    // Title, artist, like.
    QFont titleFont = font(); titleFont.setBold(true); titleFont.setPixelSize(qBound(16, height() / 16, 22)); p.setFont(titleFont);
    p.setPen(textColor);
    p.drawText(l.title, Qt::AlignLeft | Qt::AlignVCenter, QFontMetrics(titleFont).elidedText(titleText.isEmpty() ? "Nothing playing" : titleText, Qt::ElideRight, l.title.width()));
    QFont artistFont = font(); artistFont.setPixelSize(13); p.setFont(artistFont); p.setPen(mutedColor);
    p.drawText(l.artist, Qt::AlignLeft | Qt::AlignVCenter, QFontMetrics(artistFont).elidedText(artistText, Qt::ElideRight, l.artist.width()));
    if (liked) glyph(l.like, glyphs::Kind::CheckCircle, accent, 28, usable);
    else glyph(l.like, glyphs::Kind::AddCircle, hot == Part::Like ? textColor : mutedColor, 28, usable);

    // Close and the resize corner.
    if (hot == Part::Options) { p.setPen(Qt::NoPen); p.setBrush(QColor(255, 255, 255, 40)); p.drawEllipse(l.options); }
    glyph(l.options, glyphs::Kind::Options, textColor, 20, hot == Part::Options ? 1.0 : 0.85);
    if (hot == Part::Close) { p.setPen(Qt::NoPen); p.setBrush(QColor(255, 255, 255, 40)); p.drawEllipse(l.close); }
    glyph(l.close, glyphs::Kind::Close, textColor, 22, hot == Part::Close ? 1.0 : 0.85);
    glyph(l.grip, glyphs::Kind::Grip, mutedColor, 14, 0.7);
    // A few dots at the top show that the window can be dragged.
    p.setPen(Qt::NoPen); p.setBrush(QColor(255, 255, 255, 90));
    for (int i = 0; i < 4; ++i) for (int j = 0; j < 2; ++j) p.drawEllipse(QPointF(width() / 2.0 - 7.5 + i * 5, 14.0 + j * 4), 1.0, 1.0);

    // A thin edge that is light at the top and fades towards the bottom, like light catching glass.
    QLinearGradient edgeLine(0, 0, 0, height()); edgeLine.setColorAt(0, QColor(255, 255, 255, 90)); edgeLine.setColorAt(0.5, QColor(255, 255, 255, 34)); edgeLine.setColorAt(1, QColor(255, 255, 255, 22));
    p.setBrush(Qt::NoBrush); p.setPen(QPen(QBrush(edgeLine), 1)); p.drawRoundedRect(body, 16, 16);
}

void MiniPlayer::mousePressEvent(QMouseEvent *event)
{
    if (event->button() != Qt::LeftButton) return;
    const QPoint point = event->position().toPoint();
    const Part part = partAt(point);
    const bool needsTrack = part == Part::Previous || part == Part::PlayPause || part == Part::Next || part == Part::Repeat || part == Part::Seek || part == Part::Like || part == Part::Shuffle || part == Part::Share;
    if (needsTrack && !active) return;
    if (part == Part::None || part == Part::Grip) {
        if (auto *handle = windowHandle()) {
            const Qt::Edges edges = part == Part::Grip ? (Qt::RightEdge | Qt::BottomEdge) : edgesAt(point);
            if (edges) handle->startSystemResize(edges); else handle->startSystemMove();
        }
        return;
    }
    pressed = part;
    if (part == Part::Seek && duration > 0) { dragPosition = positionAt(point.x()); update(); }
}

void MiniPlayer::mouseMoveEvent(QMouseEvent *event)
{
    const QPoint point = event->position().toPoint();
    if (pressed == Part::Seek && duration > 0) { dragPosition = positionAt(point.x()); update(); return; }
    const Part part = partAt(point);
    if (part != hot) { hot = part; update(); }
    const Qt::Edges edges = part == Part::None ? edgesAt(point) : Qt::Edges();
    if (part == Part::Grip || edges == (Qt::RightEdge | Qt::BottomEdge) || edges == (Qt::LeftEdge | Qt::TopEdge)) setCursor(Qt::SizeFDiagCursor);
    else if (edges == (Qt::RightEdge | Qt::TopEdge) || edges == (Qt::LeftEdge | Qt::BottomEdge)) setCursor(Qt::SizeBDiagCursor);
    else if (edges & (Qt::LeftEdge | Qt::RightEdge)) setCursor(Qt::SizeHorCursor);
    else if (edges & (Qt::TopEdge | Qt::BottomEdge)) setCursor(Qt::SizeVerCursor);
    else setCursor(part == Part::None ? Qt::ArrowCursor : Qt::PointingHandCursor);
}

void MiniPlayer::mouseReleaseEvent(QMouseEvent *event)
{
    if (event->button() != Qt::LeftButton || pressed == Part::None) return;
    const Part was = pressed;
    pressed = Part::None;
    const QPoint point = event->position().toPoint();
    if (was == Part::Seek) {
        const qint64 target = dragPosition >= 0 ? positionAt(point.x()) : -1;
        dragPosition = -1;
        if (target >= 0) { position = target; emit seekRequested(target); }
        update();
        return;
    }
    if (partAt(point) != was) { update(); return; }
    switch (was) {
    case Part::Close: emit closeRequested(); break;
    case Part::Mute: emit muteRequested(); break;
    case Part::Previous: emit previousRequested(); break;
    case Part::PlayPause: emit playPauseRequested(); break;
    case Part::Next: emit nextRequested(); break;
    case Part::Repeat: emit repeatRequested(); break;
    case Part::Like: emit likeRequested(); break;
    case Part::Shuffle: emit shuffleRequested(); break;
    case Part::Share: emit shareRequested(); break;
    case Part::Options: showOptions(); break;
    default: break;
    }
    update();
}

void MiniPlayer::enterEvent(QEnterEvent *event) { inside = true; fadeTo(1.0); QWidget::enterEvent(event); }
void MiniPlayer::leaveEvent(QEvent *event) { inside = false; hot = Part::None; fadeTo(0.0); update(); QWidget::leaveEvent(event); }
void MiniPlayer::focusInEvent(QFocusEvent *event) { update(); QWidget::focusInEvent(event); }
void MiniPlayer::focusOutEvent(QFocusEvent *event) { update(); QWidget::focusOutEvent(event); }

void MiniPlayer::keyPressEvent(QKeyEvent *event)
{
    switch (event->key()) {
    case Qt::Key_Space: if (active) emit playPauseRequested(); break;
    case Qt::Key_Right: if (event->modifiers() & Qt::ControlModifier) { if (active) emit nextRequested(); } else if (active && duration > 0) emit seekRequested(qMin(duration, position + 5000)); break;
    case Qt::Key_Left: if (event->modifiers() & Qt::ControlModifier) { if (active) emit previousRequested(); } else if (active && duration > 0) emit seekRequested(qMax<qint64>(0, position - 5000)); break;
    case Qt::Key_M: emit muteRequested(); break;
    case Qt::Key_Escape: emit closeRequested(); break;
    default: QWidget::keyPressEvent(event); return;
    }
}

bool MiniPlayer::event(QEvent *event)
{
    if (event->type() == QEvent::ToolTip) {
        const auto *help = static_cast<QHelpEvent *>(event);
        const QString tip = tipFor(partAt(help->pos()));
        if (tip.isEmpty()) QToolTip::hideText(); else QToolTip::showText(help->globalPos(), tip, this);
        return true;
    }
    return QWidget::event(event);
}
