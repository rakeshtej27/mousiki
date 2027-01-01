#include "playerwindow.h"

#include <QApplication>
#include <QStyleFactory>

int main(int argc, char *argv[])
{
    QApplication app(argc, argv);
    QApplication::setApplicationName("mousiki");
    QApplication::setOrganizationName("mousiki");
    QApplication::setApplicationVersion("1.0.17");
    QApplication::setStyle(QStyleFactory::create("Fusion"));

    PlayerWindow window;
    window.show();
    return app.exec();
}

