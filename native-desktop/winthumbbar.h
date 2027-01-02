#pragma once

// The four buttons under the window preview that Windows shows when the pointer rests on the taskbar button
// (like, previous, play/pause, next). Windows only; it talks to the taskbar through ITaskbarList3 and uses no Qt.
#ifdef _WIN32
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace winthumb {

enum Button { Like = 0, Previous = 1, PlayPause = 2, Next = 3, ButtonCount = 4 };

struct Image {
    int size = 0;                    // width and height in pixels
    std::vector<uint8_t> bgra;       // size * size * 4 bytes, premultiplied alpha
};

class ThumbBar {
public:
    using Handler = std::function<void(Button)>;
    ThumbBar(void *hwnd, Handler onClick);
    ~ThumbBar();
    ThumbBar(const ThumbBar &) = delete;
    ThumbBar &operator=(const ThumbBar &) = delete;

    // Call with the MSG of every native event of the window. Returns true when the message was for the buttons.
    bool handleNativeEvent(void *msg);

    void set(Button button, const Image &image, const std::wstring &tooltip, bool enabled);

private:
    struct Impl;
    Impl *d;
};

}  // namespace winthumb
#endif
