export function seedTimestamp(input: string | undefined): string {
  if (!input) return new Date().toISOString().replace(/\.\d{3}Z$/, "+0000");
  return input.replace(/Z$/, "+0000");
}

export function facebookUserKey(input: {
  email?: string | null;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  const email = input.email?.split("@")[0]?.trim().toLowerCase();
  if (email) return email.replace(/[^a-z0-9]+/g, "");
  const name = input.name ?? [input.first_name, input.last_name].filter(Boolean).join(" ");
  return (name || "facebookuser").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function pageSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .slice(0, 48) || "page"
  );
}
