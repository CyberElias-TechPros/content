import { Box, CardMedia, Link } from "@mui/material";
import type { MediaItem } from "@createsphere/types";

/**
 * Renders a post's attachments.
 *
 * Three decisions that matter more than they look:
 *
 * 1. **`loading="lazy"` on every image.** Media is served through the Worker, so each image is one request
 *    against the 100,000/day budget. Lazy loading means images below the fold cost nothing until seen.
 * 2. **A fixed aspect box per tile.** Without it, late-loading images shove the text around and the feed jumps
 *    under the reader's thumb — the most common way a feed feels broken on a phone.
 * 3. **PDFs are links, never embeds.** An embedded viewer is a document rendered inside our origin; a plain
 *    link hands that to the browser safely.
 */
export default function MediaGallery({ media }: { media?: MediaItem[] }) {
  const items = (media ?? []).filter(Boolean);
  if (items.length === 0) return null;

  const columns = items.length === 1 ? 1 : 2;

  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: `repeat(${columns}, 1fr)`,
        gap: 1,
        mt: 1.5,
        maxWidth: items.length === 1 ? 520 : "100%",
      }}
    >
      {items.map((item) => (
        <Box
          key={item.id}
          sx={{
            position: "relative",
            aspectRatio: items.length === 1 ? "16 / 10" : "1 / 1",
            borderRadius: 1.5,
            overflow: "hidden",
            bgcolor: "action.hover",
          }}
        >
          {item.contentType === "application/pdf" ? (
            <Link
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 13, fontWeight: 700 }}
            >
              Open PDF
            </Link>
          ) : (
            <CardMedia
              component="img"
              src={item.url}
              alt=""
              loading="lazy"
              decoding="async"
              sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
            />
          )}
        </Box>
      ))}
    </Box>
  );
}
