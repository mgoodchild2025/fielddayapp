-- The icon an org admin picked for a custom navigation link (a key from
-- NAV_LINK_ICONS in lib/nav-link-icons.ts). NULL = the default for the link's
-- type (a page for a document, an arrow for a URL).
ALTER TABLE public.org_nav_links
  ADD COLUMN IF NOT EXISTS icon text CHECK (icon IS NULL OR icon ~ '^[a-z-]{1,24}$');
