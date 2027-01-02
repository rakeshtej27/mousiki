#include "glyphs.h"

#include <QFont>
#include <QPainter>
#include <QPainterPath>

namespace glyphs {

QImage render(Kind kind, int px, const QColor &color, qreal dpr, const QColor &mark)
{
    QImage image(QSize(qRound(px * dpr), qRound(px * dpr)), QImage::Format_ARGB32_Premultiplied);
    image.setDevicePixelRatio(dpr);
    image.fill(Qt::transparent);
    QPainter p(&image);
    p.setRenderHints(QPainter::Antialiasing | QPainter::SmoothPixmapTransform);
    p.scale(px / 24.0, px / 24.0);  // every shape below is drawn on a 24 x 24 grid
    QPen line(color, 2.0, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin);
    p.setPen(Qt::NoPen);
    p.setBrush(color);

    auto triangle = [&](QPointF a, QPointF b, QPointF c) {
        p.setPen(QPen(color, 1.6, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
        p.drawPolygon(QPolygonF{a, b, c});
        p.setPen(Qt::NoPen);
    };
    auto speaker = [&] {
        p.setPen(QPen(color, 1.4, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
        p.drawPolygon(QPolygonF{{4, 9.5}, {8, 9.5}, {12.5, 5.5}, {12.5, 18.5}, {8, 14.5}, {4, 14.5}});
        p.setPen(Qt::NoPen);
    };

    switch (kind) {
    case Kind::Play: triangle({8, 5.5}, {19, 12}, {8, 18.5}); break;
    case Kind::Pause:
        p.drawRoundedRect(QRectF(6.5, 5, 3.8, 14), 1.2, 1.2);
        p.drawRoundedRect(QRectF(13.7, 5, 3.8, 14), 1.2, 1.2);
        break;
    case Kind::Previous:
        p.drawRoundedRect(QRectF(5, 6, 2.4, 12), 1.1, 1.1);
        triangle({18.5, 6}, {9.5, 12}, {18.5, 18});
        break;
    case Kind::Next:
        p.drawRoundedRect(QRectF(16.6, 6, 2.4, 12), 1.1, 1.1);
        triangle({5.5, 6}, {14.5, 12}, {5.5, 18});
        break;
    case Kind::Repeat:
    case Kind::RepeatOne: {
        p.setPen(line);
        p.setBrush(Qt::NoBrush);
        QPainterPath top; top.moveTo(7, 7); top.lineTo(16.5, 7); top.arcTo(QRectF(14.5, 7, 4, 4), 90, -90); top.lineTo(18.5, 11);
        QPainterPath bottom; bottom.moveTo(17, 17); bottom.lineTo(7.5, 17); bottom.arcTo(QRectF(5.5, 13, 4, 4), 270, -90); bottom.lineTo(5.5, 13);
        p.drawPath(top); p.drawPath(bottom);
        p.setPen(Qt::NoPen); p.setBrush(color);
        p.drawPolygon(QPolygonF{{16, 3.8}, {20, 7}, {16, 10.2}});
        p.drawPolygon(QPolygonF{{8, 13.8}, {4, 17}, {8, 20.2}});
        if (kind == Kind::RepeatOne) {
            QFont f; f.setPixelSize(8); f.setBold(true); p.setFont(f);
            p.setPen(color); p.drawText(QRectF(8.5, 8.5, 7, 7), Qt::AlignCenter, "1");
        }
        break;
    }
    case Kind::Volume:
        speaker();
        p.setPen(QPen(color, 1.8, Qt::SolidLine, Qt::RoundCap)); p.setBrush(Qt::NoBrush);
        p.drawArc(QRectF(8.5, 8, 9, 8), -50 * 16, 100 * 16);
        p.drawArc(QRectF(7, 4.5, 14, 15), -50 * 16, 100 * 16);
        break;
    case Kind::Muted:
        speaker();
        p.setPen(QPen(color, 1.8, Qt::SolidLine, Qt::RoundCap));
        p.drawLine(QPointF(15.5, 9.5), QPointF(21, 14.5)); p.drawLine(QPointF(21, 9.5), QPointF(15.5, 14.5));
        break;
    case Kind::Close:
        p.setPen(QPen(color, 2.0, Qt::SolidLine, Qt::RoundCap));
        p.drawLine(QPointF(6.5, 6.5), QPointF(17.5, 17.5)); p.drawLine(QPointF(17.5, 6.5), QPointF(6.5, 17.5));
        break;
    case Kind::Grip:
        p.setPen(QPen(color, 1.6, Qt::SolidLine, Qt::RoundCap));
        p.drawLine(QPointF(20, 9), QPointF(9, 20)); p.drawLine(QPointF(20, 14.5), QPointF(14.5, 20));
        break;
    case Kind::CheckCircle:
        p.drawEllipse(QRectF(2, 2, 20, 20));
        p.setPen(QPen(mark, 2.2, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin)); p.setBrush(Qt::NoBrush);
        p.drawPolyline(QPolygonF{{7.2, 12.4}, {10.5, 15.6}, {16.8, 8.8}});
        break;
    case Kind::AddCircle:
        p.setPen(QPen(color, 1.8)); p.setBrush(Qt::NoBrush);
        p.drawEllipse(QRectF(2.9, 2.9, 18.2, 18.2));
        p.setPen(QPen(color, 2.0, Qt::SolidLine, Qt::RoundCap));
        p.drawLine(QPointF(12, 7.6), QPointF(12, 16.4)); p.drawLine(QPointF(7.6, 12), QPointF(16.4, 12));
        break;
    case Kind::Shuffle: {
        p.setPen(line); p.setBrush(Qt::NoBrush);
        QPainterPath down; down.moveTo(4, 7); down.lineTo(7, 7); down.cubicTo(11, 7, 12.5, 17, 16.5, 17); down.lineTo(18, 17);
        QPainterPath up; up.moveTo(4, 17); up.lineTo(7, 17); up.cubicTo(11, 17, 12.5, 7, 16.5, 7); up.lineTo(18, 7);
        p.drawPath(down); p.drawPath(up);
        p.setPen(Qt::NoPen); p.setBrush(color);
        p.drawPolygon(QPolygonF{{16.5, 3.8}, {21, 7}, {16.5, 10.2}});
        p.drawPolygon(QPolygonF{{16.5, 13.8}, {21, 17}, {16.5, 20.2}});
        break;
    }
    case Kind::Share:
        p.setPen(line); p.setBrush(Qt::NoBrush);
        p.drawPolyline(QPolygonF{{7.5, 10}, {5.5, 10}, {5.5, 20}, {18.5, 20}, {18.5, 10}, {16.5, 10}});
        p.drawLine(QPointF(12, 4), QPointF(12, 14.5));
        p.drawPolyline(QPolygonF{{8.5, 7.5}, {12, 4}, {15.5, 7.5}});
        break;
    case Kind::Options:
        p.setPen(line);
        p.drawLine(QPointF(4, 8), QPointF(20, 8)); p.drawLine(QPointF(4, 16), QPointF(20, 16));
        p.setBrush(QColor(20, 24, 22));
        p.drawEllipse(QPointF(15, 8), 2.6, 2.6); p.drawEllipse(QPointF(9, 16), 2.6, 2.6);
        break;
    }
    p.end();
    return image;
}

}  // namespace glyphs
