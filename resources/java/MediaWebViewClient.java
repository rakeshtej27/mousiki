package app.mousiki.player;

import android.content.ContentResolver;
import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Serves songs found on the device to the page. Capacitor's own handler answers a Range request with the
 * file from byte 0 and a wrong total size, so songs that must be read from the middle or the end failed.
 * This one returns exactly the bytes asked for. Only the phone's music index can be read through it.
 */
public class MediaWebViewClient extends BridgeWebViewClient {
    private static final String PREFIX = "/_capacitor_content_";

    public MediaWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String path = request.getUrl().getPath();
        if (path == null || !path.startsWith(PREFIX + "/")) return super.shouldInterceptRequest(view, request);
        String rest = path.substring(PREFIX.length());
        if (!rest.matches("/media/[a-z_]+/audio/media/[0-9]+")) return failure(403, "Forbidden", null);
        return serve(view.getContext(), request, Uri.parse("content:/" + rest));
    }

    private WebResourceResponse serve(Context context, WebResourceRequest request, Uri uri) {
        try {
            ContentResolver resolver = context.getContentResolver();
            AssetFileDescriptor file = resolver.openAssetFileDescriptor(uri, "r");
            if (file == null) return failure(404, "Not Found", null);
            long total = file.getLength();
            if (total < 0) total = file.getParcelFileDescriptor().getStatSize();
            String type = resolver.getType(uri);
            if (type == null || !type.startsWith("audio/")) type = "audio/mpeg";

            String header = request.getRequestHeaders().get("Range");
            if (header == null) header = request.getRequestHeaders().get("range");
            ByteRange range = ByteRange.parse(header, total);
            if (range == null) {
                file.close();
                return failure(416, "Range Not Satisfiable", "bytes */" + total);
            }

            FileInputStream in = file.createInputStream();
            long skipped = 0;
            while (skipped < range.start) {
                long step = in.skip(range.start - skipped);
                if (step <= 0) break;
                skipped += step;
            }
            Map<String, String> headers = new HashMap<>();
            headers.put("Accept-Ranges", "bytes");
            InputStream body = in;
            if (total > 0) {
                headers.put("Content-Length", String.valueOf(range.end - range.start + 1));
                body = new Bounded(in, range.end - range.start + 1);
            }
            if (range.partial) headers.put("Content-Range", "bytes " + range.start + "-" + range.end + "/" + total);
            return new WebResourceResponse(type, null, range.partial ? 206 : 200, range.partial ? "Partial Content" : "OK", headers, body);
        } catch (Exception e) {
            return failure(404, "Not Found", null);
        }
    }

    private static WebResourceResponse failure(int status, String reason, String contentRange) {
        Map<String, String> headers = new HashMap<>();
        if (contentRange != null) headers.put("Content-Range", contentRange);
        return new WebResourceResponse("text/plain", "utf-8", status, reason, headers, new ByteArrayInputStream(new byte[0]));
    }

    /** Stops after the requested number of bytes. */
    private static final class Bounded extends FilterInputStream {
        private long left;

        Bounded(InputStream in, long left) {
            super(in);
            this.left = left;
        }

        @Override
        public int read() throws IOException {
            if (left <= 0) return -1;
            int b = super.read();
            if (b >= 0) left--;
            return b;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            if (left <= 0) return -1;
            int n = super.read(buffer, offset, (int) Math.min(length, left));
            if (n > 0) left -= n;
            return n;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(super.available(), left);
        }
    }
}
