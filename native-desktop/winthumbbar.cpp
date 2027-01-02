#ifdef _WIN32
#include "winthumbbar.h"

#include <cstring>
#include <windows.h>
#include <shobjidl.h>

namespace winthumb {

struct ThumbBar::Impl {
    HWND hwnd = nullptr;
    UINT createdMessage = 0;      // "TaskbarButtonCreated": sent when the taskbar button exists (again after Explorer restarts)
    ITaskbarList3 *list = nullptr;
    bool added = false;
    Handler onClick;
    HICON icons[ButtonCount] = {};
    std::wstring tips[ButtonCount];
    bool enabled[ButtonCount] = {};

    static HICON makeIcon(const Image &image)
    {
        if (image.size <= 0 || image.bgra.size() < static_cast<size_t>(image.size) * image.size * 4) return nullptr;
        BITMAPV5HEADER header = {};
        header.bV5Size = sizeof(header);
        header.bV5Width = image.size;
        header.bV5Height = -image.size;   // top-down
        header.bV5Planes = 1;
        header.bV5BitCount = 32;
        header.bV5Compression = BI_BITFIELDS;
        header.bV5RedMask = 0x00FF0000; header.bV5GreenMask = 0x0000FF00; header.bV5BlueMask = 0x000000FF; header.bV5AlphaMask = 0xFF000000;
        void *pixels = nullptr;
        HDC screen = GetDC(nullptr);
        HBITMAP color = CreateDIBSection(screen, reinterpret_cast<BITMAPINFO *>(&header), DIB_RGB_COLORS, &pixels, nullptr, 0);
        ReleaseDC(nullptr, screen);
        if (!color || !pixels) return nullptr;
        memcpy(pixels, image.bgra.data(), static_cast<size_t>(image.size) * image.size * 4);
        HBITMAP mask = CreateBitmap(image.size, image.size, 1, 1, nullptr);   // unused when the colour bitmap has alpha
        ICONINFO info = {};
        info.fIcon = TRUE; info.hbmColor = color; info.hbmMask = mask;
        HICON icon = CreateIconIndirect(&info);
        DeleteObject(color); DeleteObject(mask);
        return icon;
    }

    THUMBBUTTON describe(int i, DWORD mask) const
    {
        THUMBBUTTON b = {};
        b.dwMask = static_cast<THUMBBUTTONMASK>(mask);
        b.iId = static_cast<UINT>(i);
        b.hIcon = icons[i];
        wcsncpy(b.szTip, tips[i].c_str(), ARRAYSIZE(b.szTip) - 1);
        b.dwFlags = static_cast<THUMBBUTTONFLAGS>(enabled[i] ? THBF_ENABLED : THBF_DISABLED);
        return b;
    }

    void connectToTaskbar()
    {
        if (list) { list->Release(); list = nullptr; }
        added = false;
        if (FAILED(CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&list))) || !list) { list = nullptr; return; }
        if (FAILED(list->HrInit())) { list->Release(); list = nullptr; return; }
        THUMBBUTTON buttons[ButtonCount];
        for (int i = 0; i < ButtonCount; ++i) buttons[i] = describe(i, THB_ICON | THB_TOOLTIP | THB_FLAGS);
        added = SUCCEEDED(list->ThumbBarAddButtons(hwnd, ButtonCount, buttons));
    }

    void push()
    {
        if (!list || !added) return;
        THUMBBUTTON buttons[ButtonCount];
        for (int i = 0; i < ButtonCount; ++i) buttons[i] = describe(i, THB_ICON | THB_TOOLTIP | THB_FLAGS);
        list->ThumbBarUpdateButtons(hwnd, ButtonCount, buttons);
    }
};

ThumbBar::ThumbBar(void *hwnd, Handler onClick) : d(new Impl)
{
    d->hwnd = static_cast<HWND>(hwnd);
    d->onClick = std::move(onClick);
    d->createdMessage = RegisterWindowMessageW(L"TaskbarButtonCreated");
    ChangeWindowMessageFilterEx(d->hwnd, d->createdMessage, MSGFLT_ALLOW, nullptr);
    for (int i = 0; i < ButtonCount; ++i) d->tips[i] = L"";
}

ThumbBar::~ThumbBar()
{
    if (d->list) d->list->Release();
    for (HICON icon : d->icons) if (icon) DestroyIcon(icon);
    delete d;
}

bool ThumbBar::handleNativeEvent(void *message)
{
    const MSG *msg = static_cast<const MSG *>(message);
    if (msg->message == d->createdMessage) {
        d->connectToTaskbar();
        return true;
    }
    if (msg->message == WM_COMMAND && HIWORD(msg->wParam) == THBN_CLICKED) {
        const int id = LOWORD(msg->wParam);
        if (id >= 0 && id < ButtonCount && d->onClick) { d->onClick(static_cast<Button>(id)); return true; }
    }
    return false;
}

void ThumbBar::set(Button button, const Image &image, const std::wstring &tooltip, bool enabled)
{
    HICON icon = Impl::makeIcon(image);
    if (icon) {
        if (d->icons[button]) DestroyIcon(d->icons[button]);
        d->icons[button] = icon;
    }
    d->tips[button] = tooltip;
    d->enabled[button] = enabled;
    // Until the taskbar has announced the button, the values are only remembered; they are used when it does.
    d->push();
}

}  // namespace winthumb
#endif
