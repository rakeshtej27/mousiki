package app.mousiki.player;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;

/**
 * A small web server that only the app can reach (127.0.0.1, random port, secret path). The page plays songs from
 * the phone through it, because a real server answers byte-range requests the way the media player expects. That is
 * what lets a two-hour file start at once, jump around, and keep going past the first hour.
 */
final class MediaServer {
    /** One song that can be read from any byte offset. */
    interface Source {
        long length();
        String type();
        InputStream open(long offset) throws IOException;
        void close();
    }

    /** Finds a song by the id the page asks for; null when there is no such song. */
    interface Opener {
        Source open(String id) throws IOException;
    }

    private static final int BUFFER = 64 * 1024;
    private static final int MAX_HEAD = 16 * 1024;

    private final ServerSocket socket;
    private final Opener opener;
    private final String token;
    private final ExecutorService workers;
    private volatile boolean running = true;

    static MediaServer start(Opener opener) throws IOException {
        MediaServer server = new MediaServer(opener);
        Thread accept = new Thread(server::acceptLoop, "mousiki-media-accept");
        accept.setDaemon(true);
        accept.start();
        return server;
    }

    private MediaServer(Opener opener) throws IOException {
        this.opener = opener;
        byte[] bytes = new byte[18];
        new SecureRandom().nextBytes(bytes);
        StringBuilder hex = new StringBuilder();
        for (byte b : bytes) hex.append(String.format(Locale.ROOT, "%02x", b));
        this.token = hex.toString();
        this.socket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        this.workers = Executors.newCachedThreadPool(new ThreadFactory() {
            private int n;
            @Override public synchronized Thread newThread(Runnable r) {
                Thread t = new Thread(r, "mousiki-media-" + (++n));
                t.setDaemon(true);
                return t;
            }
        });
    }

    /** Where songs are found, ending in a slash: add the song's id. */
    String base() {
        return "http://127.0.0.1:" + socket.getLocalPort() + "/" + token + "/";
    }

    boolean alive() {
        return running && !socket.isClosed();
    }

    void stop() {
        running = false;
        try { socket.close(); } catch (IOException ignored) { }
        workers.shutdownNow();
    }

    private void acceptLoop() {
        while (running) {
            try {
                final Socket client = socket.accept();
                workers.execute(() -> talk(client));
            } catch (IOException e) {
                if (!running || socket.isClosed()) return;
            } catch (RuntimeException e) {
                return;
            }
        }
    }

    private void talk(Socket client) {
        try {
            client.setTcpNoDelay(true);
            client.setSoTimeout(60_000);
            InputStream in = new BufferedInputStream(client.getInputStream(), 4096);
            OutputStream out = new BufferedOutputStream(client.getOutputStream(), BUFFER);
            while (running) {
                String head = readHead(in);
                if (head == null) break;
                if (!answer(head, out)) break;
                out.flush();
            }
        } catch (SocketTimeoutException ignored) {
            // idle connection: closed below
        } catch (IOException ignored) {
            // the player hung up (it does, whenever it seeks)
        } catch (RuntimeException ignored) {
            // never let one bad request take the app down
        } finally {
            try { client.close(); } catch (IOException ignored) { }
        }
    }

    /** Reads the request line and headers up to the blank line; null at end of stream. */
    private static String readHead(InputStream in) throws IOException {
        StringBuilder head = new StringBuilder();
        int state = 0; // counts how much of \r\n\r\n has been seen
        while (head.length() < MAX_HEAD) {
            int c = in.read();
            if (c < 0) return head.length() == 0 ? null : null;
            head.append((char) c);
            if ((state == 0 || state == 2) && c == '\r') state++;
            else if ((state == 1 || state == 3) && c == '\n') state++;
            else state = c == '\r' ? 1 : 0;
            if (state == 4) return head.toString();
        }
        return null;
    }

    /** Answers one request. Returns whether the connection may be used again. */
    private boolean answer(String head, OutputStream out) throws IOException {
        String[] lines = head.split("\r\n");
        String[] request = lines[0].split(" ");
        Map<String, String> headers = new HashMap<>();
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon > 0) headers.put(lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT), lines[i].substring(colon + 1).trim());
        }
        boolean keep = request.length >= 3 && request[2].equals("HTTP/1.1") && !"close".equalsIgnoreCase(headers.get("connection"));
        if (request.length < 2) { status(out, 400, "Bad Request", false); return false; }
        String method = request[0];
        if (method.equals("OPTIONS")) { status(out, 204, "No Content", keep); return keep; }
        if (!method.equals("GET") && !method.equals("HEAD")) { status(out, 405, "Method Not Allowed", keep); return keep; }

        String path = request[1];
        int cut = path.indexOf('?');
        if (cut >= 0) path = path.substring(0, cut);
        String prefix = "/" + token + "/";
        if (!path.startsWith(prefix)) { status(out, 403, "Forbidden", keep); return keep; }
        String id = path.substring(prefix.length());
        if (!id.matches("[0-9]{1,18}")) { status(out, 404, "Not Found", keep); return keep; }

        Source source;
        try {
            source = opener.open(id);
        } catch (IOException | RuntimeException e) {
            source = null;
        }
        if (source == null) { status(out, 404, "Not Found", keep); return keep; }
        try {
            long total = source.length();
            if (total <= 0) { status(out, 404, "Not Found", keep); return keep; }
            ByteRange range = ByteRange.parse(headers.get("range"), total);
            if (range == null) {
                write(out, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + total + "\r\nContent-Length: 0\r\n" + common(keep) + "\r\n");
                return keep;
            }
            long length = range.end - range.start + 1;
            StringBuilder reply = new StringBuilder();
            reply.append(range.partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            reply.append("Content-Type: ").append(source.type()).append("\r\n");
            reply.append("Content-Length: ").append(length).append("\r\n");
            reply.append("Accept-Ranges: bytes\r\n");
            if (range.partial) reply.append("Content-Range: bytes ").append(range.start).append('-').append(range.end).append('/').append(total).append("\r\n");
            reply.append(common(keep)).append("\r\n");
            write(out, reply.toString());
            if (method.equals("HEAD")) return keep;

            InputStream data = source.open(range.start);
            byte[] buffer = new byte[BUFFER];
            long left = length;
            while (left > 0) {
                int got = data.read(buffer, 0, (int) Math.min(buffer.length, left));
                if (got < 0) return false; // the file ended early: the length promised is broken, so hang up
                out.write(buffer, 0, got);
                left -= got;
            }
            return keep;
        } finally {
            source.close();
        }
    }

    private static String common(boolean keep) {
        return "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Range\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\nCache-Control: no-store\r\nConnection: "
            + (keep ? "keep-alive" : "close") + "\r\n";
    }

    private static void status(OutputStream out, int code, String reason, boolean keep) throws IOException {
        write(out, "HTTP/1.1 " + code + " " + reason + "\r\nContent-Length: 0\r\n" + common(keep) + "\r\n");
    }

    private static void write(OutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.ISO_8859_1));
    }
}
