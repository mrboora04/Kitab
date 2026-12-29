package com.kitab.app;

import java.io.File;
import java.io.IOException;
import java.util.Enumeration;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * The kinds of book files Kitab opens, in one place (the page keeps the same list in assets/js/formats.js):
 * the file endings, their MIME types, and how a file is recognised by its first bytes.
 */
final class Formats {
    private Formats() {}

    /** ending, MIME type. The longest matching ending wins (".fb2.zip" before anything else). */
    static final String[][] LIST = {
        {".pdf", "application/pdf"},
        {".epub", "application/epub+zip"},
        {".txt", "text/plain"},
        {".fb2", "application/x-fictionbook+xml"},
        {".fb2.zip", "application/x-zip-compressed-fb2"},
        {".cbz", "application/vnd.comicbook+zip"},
        {".html", "text/html"},
        {".htm", "text/html"},
        {".xhtml", "application/xhtml+xml"},
        {".md", "text/markdown"},
        {".markdown", "text/markdown"},
    };

    /** The ending of a book file name Kitab opens, or null. */
    static String ending(String name) {
        if (name == null) return null;
        String lower = name.toLowerCase(Locale.ROOT), best = null;
        for (String[] f : LIST) if (lower.endsWith(f[0]) && (best == null || f[0].length() > best.length())) best = f[0];
        return best;
    }

    static boolean isBook(String name) { return ending(name) != null; }

    /** The ending for a MIME type someone gave a file, or null. */
    static String fromMime(String type) {
        if (type == null) return null;
        String t = type.toLowerCase(Locale.ROOT);
        int semi = t.indexOf(';');
        if (semi >= 0) t = t.substring(0, semi).trim();
        for (String[] f : LIST) if (f[1].equals(t)) return f[0];
        if (t.contains("epub")) return ".epub";
        if (t.contains("pdf")) return ".pdf";
        if (t.contains("fictionbook") || t.equals("application/x-fb2")) return ".fb2";
        if (t.contains("comicbook") || t.equals("application/x-cbz")) return ".cbz";
        if (t.equals("text/x-markdown")) return ".md";
        if (t.startsWith("text/")) return ".txt";
        return null;
    }

    /** Every MIME type, for the file picker and the "Open with" list. */
    static String[] mimes() {
        java.util.LinkedHashSet<String> s = new java.util.LinkedHashSet<>();
        for (String[] f : LIST) s.add(f[1]);
        s.add("application/x-fb2");
        s.add("application/x-cbz");
        s.add("application/zip");
        s.add("application/octet-stream");
        return s.toArray(new String[0]);
    }

    /** What is inside a zip that is not an EPUB: an FB2 book (".fb2.zip"), pictures (a comic, ".cbz"), or null. */
    static String zipKind(File f) {
        int pictures = 0, other = 0;
        try (ZipFile z = new ZipFile(f)) {
            Enumeration<? extends ZipEntry> e = z.entries();
            while (e.hasMoreElements()) {
                ZipEntry x = e.nextElement();
                if (x.isDirectory()) continue;
                String n = x.getName().toLowerCase(Locale.ROOT);
                if (n.endsWith(".fb2")) return ".fb2.zip";
                if (n.matches(".*\\.(jpe?g|png|gif|webp|avif|bmp)$")) pictures++;
                else if (!n.endsWith(".xml") && !n.endsWith(".txt") && !n.contains("__macosx")) other++;
            }
        } catch (IOException bad) {
            return null;
        }
        return pictures > 0 && pictures >= other ? ".cbz" : null;
    }

    /** A text file someone chose, by its name: TXT, HTML or Markdown. */
    static boolean isTextEnding(String ending) {
        return ".txt".equals(ending) || ".html".equals(ending) || ".htm".equals(ending) || ".xhtml".equals(ending) || ".md".equals(ending) || ".markdown".equals(ending);
    }
}
