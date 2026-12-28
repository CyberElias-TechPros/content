import { Link as RouterLink } from "react-router-dom";
import { Alert, Box, Container, Divider, Link, Stack, Typography } from "@mui/material";
import { usePageMeta } from "../lib/meta";

/**
 * Privacy policy.
 *
 * Written to describe **what the system actually does**, not what a policy usually claims. Every claim here maps
 * to code: the export endpoint exists (`GET /users/me/export`), the session cookie is the only cookie, media
 * metadata lives in `media_objects`, and there is no third-party analytics script. Where something is manual, it
 * says so — a policy that promises self-serve deletion before that feature exists is a lie in a document that
 * exists specifically to be trusted.
 *
 * Marked as a draft because it has not had legal review, and that distinction is not something to hide.
 */
export default function Privacy() {
  usePageMeta("Privacy", "What CreateSphere stores, why, and how to get it back or remove it.");

  const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <Box component="section" sx={{ mb: 3 }}>
      <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 1 }}>
        {title}
      </Typography>
      <Stack spacing={1.2}>{children}</Stack>
    </Box>
  );

  const P = ({ children }: { children: React.ReactNode }) => (
    <Typography sx={{ fontSize: 15, lineHeight: 1.75, color: "text.secondary" }}>{children}</Typography>
  );

  return (
    <Container maxWidth="md" sx={{ py: 5 }}>
      <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
        Privacy
      </Typography>
      <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 3 }}>
        Draft pending legal review · last updated when the code changed, not when a lawyer read it
      </Typography>

      <Alert severity="info" sx={{ mb: 4 }}>
        The short version: one cookie, no tracking scripts, no advertising identifiers, no data sold. You can
        download everything we hold about you from your profile, in one file.
      </Alert>

      <Section title="What we store">
        <P>
          <strong>Your account:</strong> email address, username, a password hash if you set a password, and the
          public keys of any passkeys you register. Private keys never leave your device — we cannot sign in as you.
        </P>
        <P>
          <strong>What you post:</strong> communities, posts, comments, reactions and bookmarks you create, with
          timestamps. Edits are recorded in an audit log, which is how the app can tell a reader that a post was
          edited.
        </P>
        <P>
          <strong>Files you upload:</strong> the image or document itself, plus its size, type and the date. Photos
          are re-encoded in your browser before upload, which strips location data; the file you choose never leaves
          your device carrying its GPS coordinates.
        </P>
        <P>
          <strong>Progress:</strong> XP, coins, reputation, streaks, lesson progress, game results and studio
          projects. XP and coin records are append-only ledgers — they cannot be edited, only added to.
        </P>
        <P>
          <strong>Safety records:</strong> reports you file or that are filed about your content, and moderation
          actions taken. We keep these separate from your public profile.
        </P>
        <P>
          <strong>Technical records:</strong> your session records, and rate-limit counters keyed by a hash of your
          IP address — hashed so the raw address is not stored.
        </P>
      </Section>

      <Divider sx={{ my: 3 }} />

      <Section title="Cookies">
        <P>
          Exactly one: a session cookie, set when you sign in, marked HttpOnly and SameSite. It is what keeps you
          signed in. There is no analytics cookie, no advertising cookie, and no third-party script that sets one —
          which is also why you have not seen a consent banner.
        </P>
      </Section>

      <Section title="Who else is involved">
        <P>
          Hosting, database and file storage run on Cloudflare. Error monitoring runs on Sentry, configured to
          receive crashes rather than browsing data. Uptime monitors check a health endpoint that contains no
          personal data. If email is enabled, Brevo sends it and holds your address for that purpose.
        </P>
        <P>
          That is the whole list. Nothing here is sold, rented, or shared with advertisers, and there is no
          third-party tracking pixel anywhere in the product.
        </P>
      </Section>

      <Divider sx={{ my: 3 }} />

      <Section title="Getting your data back">
        <P>
          In your profile there is a <strong>Download my data</strong> button. It returns a single JSON file
          containing your account, profile, communities, posts, comments, reactions, bookmarks, XP and coin
          history, lesson progress, game results, studio projects, upload metadata, notifications, reports you
          filed and your sessions. It does not include other people's content or moderation notes about you.
        </P>
      </Section>

      <Section title="Deleting things">
        <P>
          Deleting a post hides it immediately and removes it from feeds and search. The record is retained
          internally so that replies, moderation history and the XP ledger stay consistent — an append-only ledger
          that silently rewrites history would be worth less than one that does not.
        </P>
        <P>
          <strong>Full account deletion is currently handled by request</strong>, not self-serve. That is a real gap
          and is listed as such in the project roadmap: the request path exists, the automated purge does not. Ask
          and it gets done.
        </P>
      </Section>

      <Section title="Children">
        <P>
          CreateSphere is not intended for anyone under 13, and accounts found to belong to a child will be
          removed. The minimum age is stated at sign-up.
        </P>
      </Section>

      <Section title="Changes">
        <P>
          When this document changes materially, members are told in-app. The date above is when the underlying
          behaviour last changed.
        </P>
      </Section>

      <Divider sx={{ my: 3 }} />

      <Link component={RouterLink} to="/" sx={{ fontWeight: 700 }}>
        ← Back to CreateSphere
      </Link>
    </Container>
  );
}
