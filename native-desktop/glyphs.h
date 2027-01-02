#pragma once

#include <QColor>
#include <QImage>

// Small flat icons drawn with QPainter, so the mini player and the Windows taskbar preview buttons look the same
// on every screen density without shipping image files.
namespace glyphs {

enum class Kind { Previous, Next, Play, Pause, Repeat, RepeatOne, Volume, Muted, Close, Grip, AddCircle, CheckCircle, Shuffle, Share, Options };

// `px` is the size in device-independent pixels; the image is `px * dpr` wide. `mark` is the colour of the tick or
// plus inside the two circle icons (the circle itself uses `color`).
QImage render(Kind kind, int px, const QColor &color, qreal dpr = 1.0, const QColor &mark = QColor(14, 20, 16));

}  // namespace glyphs
