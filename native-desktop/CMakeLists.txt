cmake_minimum_required(VERSION 3.21)
project(mousiki LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)

find_package(Qt6 6.8 REQUIRED COMPONENTS Widgets Multimedia Network Concurrent)

qt_add_executable(mousiki
    main.cpp
    playerwindow.cpp
    playerwindow.h
    miniplayer.cpp
    miniplayer.h
    glyphs.cpp
    glyphs.h
    winthumbbar.cpp
    winthumbbar.h
)
target_link_libraries(mousiki PRIVATE Qt6::Widgets Qt6::Multimedia Qt6::Network Qt6::Concurrent)
if(WIN32)
    target_link_libraries(mousiki PRIVATE ole32 uuid)
endif()
set_target_properties(mousiki PROPERTIES
    WIN32_EXECUTABLE TRUE
    MACOSX_BUNDLE TRUE
    MACOSX_BUNDLE_GUI_IDENTIFIER app.mousiki.player
    MACOSX_BUNDLE_BUNDLE_NAME mousiki
)

install(TARGETS mousiki RUNTIME DESTINATION bin BUNDLE DESTINATION .)

