package app.mousiki.player;

import android.content.ContentResolver;
import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;

/** Opens songs from the phone's music index for {@link MediaServer}. Only audio in that index can be reached. */
final class DeviceSources implements MediaServer.Opener {
    private final Context context;

    DeviceSources(Context context) {
        this.context = context.getApplicationContext();
    }

    @Override
    public MediaServer.Source open(String id) throws IOException {
        ContentResolver resolver = context.getContentResolver();
        Uri uri = Uri.parse("content://media/external/audio/media/" + id);
        final AssetFileDescriptor file = resolver.openAssetFileDescriptor(uri, "r");
        if (file == null) return null;
        long size = file.getLength();
        if (size < 0) size = file.getParcelFileDescriptor().getStatSize();
        final long total = size;
        String found = resolver.getType(uri);
        final String type = found != null && found.startsWith("audio/") ? found : "audio/mpeg";
        return new MediaServer.Source() {
            @Override public long length() { return total; }
            @Override public String type() { return type; }
            @Override public InputStream open(long offset) throws IOException {
                FileInputStream stream = new FileInputStream(file.getFileDescriptor());
                stream.getChannel().position(file.getStartOffset() + offset);
                return stream;
            }
            @Override public void close() { try { file.close(); } catch (IOException ignored) { } }
        };
    }
}
