-- 098: state of organization for the Directory company (prompt153).
-- Printed in the subcontract entity line ("..., a LLC of the State of Oklahoma"). NULL = never set; the app then prints Texas.
-- Nullable with no default on purpose: existing rows are not stamped. The code ships before this migration and works without it.
ALTER TABLE public.sub_directory ADD COLUMN IF NOT EXISTS state_of_organization text;
COMMENT ON COLUMN public.sub_directory.state_of_organization IS 'State the company is organized in (e.g. Oklahoma). NULL = not set, contracts print Texas.';
