package app.mousiki.player;

/** Works out which bytes of a file a "Range" request header asks for. */
final class ByteRange {
    final long start;
    final long end; // inclusive
    final boolean partial;

    private ByteRange(long start, long end, boolean partial) {
        this.start = start;
        this.end = end;
        this.partial = partial;
    }

    /** Returns null when the range lies outside the file (answer 416). */
    static ByteRange parse(String header, long total) {
        ByteRange whole = new ByteRange(0, total - 1, false);
        if (header == null || total <= 0 || !header.startsWith("bytes=")) return whole;
        String first = header.substring(6).split(",")[0].trim();
        String[] parts = first.split("-", -1);
        if (parts.length != 2) return whole;
        try {
            long start;
            long end = total - 1;
            if (parts[0].isEmpty()) {
                long last = Long.parseLong(parts[1]);
                if (last <= 0) return null;
                start = Math.max(0, total - last);
            } else {
                start = Long.parseLong(parts[0]);
                if (!parts[1].isEmpty()) end = Math.min(end, Long.parseLong(parts[1]));
            }
            if (start < 0 || start >= total || start > end) return null;
            return new ByteRange(start, end, true);
        } catch (NumberFormatException e) {
            return whole;
        }
    }
}
