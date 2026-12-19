import type { Context, RouteContext } from "@emulators/core";
import { getLinkedInStore } from "../store.js";
import { organizationUrn, parseBoundedInt, parseRestliList, restliPaging, unauthorized } from "../helpers.js";
import type { LinkedInOrganization, LinkedInOrganizationAcl, LinkedInUser } from "../entities.js";

function userinfo(user: LinkedInUser): Record<string, unknown> {
  return {
    sub: user.person_id,
    name: user.name,
    given_name: user.first_name,
    family_name: user.last_name,
    picture: user.picture ?? undefined,
    email: user.email,
    email_verified: user.email_verified,
    locale: user.locale,
  };
}

function meResponse(user: LinkedInUser): Record<string, unknown> {
  const locale = user.locale.replace("-", "_");
  return {
    id: user.person_id,
    vanityName: user.vanity_name,
    localizedFirstName: user.first_name,
    localizedLastName: user.last_name,
    firstName: {
      localized: { [locale]: user.first_name },
      preferredLocale: { country: "US", language: "en" },
    },
    lastName: {
      localized: { [locale]: user.last_name },
      preferredLocale: { country: "US", language: "en" },
    },
    headline: {
      localized: { [locale]: user.headline },
      preferredLocale: { country: "US", language: "en" },
    },
    profilePicture: {
      displayImage: `urn:li:digitalmediaAsset:${user.person_id}`,
      "displayImage~": user.picture
        ? {
            elements: [{ identifiers: [{ identifier: user.picture }] }],
          }
        : { elements: [] },
    },
  };
}

function organizationToApi(org: LinkedInOrganization): Record<string, unknown> {
  const id = /^\d+$/.test(org.organization_id) ? Number(org.organization_id) : org.organization_id;
  return {
    id,
    vanityName: org.vanity_name,
    name: org.localized_name,
    localizedName: org.localized_name,
    localizedDescription: org.localized_description,
    localizedWebsite: org.localized_website ?? undefined,
    primaryOrganizationType: org.primary_organization_type,
    locations: [],
    groups: [],
    versionTag: "1",
    logoV2: {
      original: `urn:li:digitalmediaAsset:${org.organization_id}`,
      cropped: `urn:li:digitalmediaAsset:${org.organization_id}`,
      "original~": {
        elements: org.logo_url ? [{ identifiers: [{ identifier: org.logo_url }] }] : [],
      },
    },
    coverPhotoV2: {
      original: `urn:li:digitalmediaAsset:${org.organization_id}`,
      cropped: `urn:li:digitalmediaAsset:${org.organization_id}`,
    },
  };
}

function aclToRest(acl: LinkedInOrganizationAcl): Record<string, unknown> {
  return {
    role: acl.role,
    roleAssignee: `urn:li:person:${acl.person_id}`,
    organization: organizationUrn(acl.organization_id),
    organizationTarget: organizationUrn(acl.organization_id),
    organizationalTarget: organizationUrn(acl.organization_id),
    state: acl.state,
  };
}

function aclToLegacy(acl: LinkedInOrganizationAcl, org?: LinkedInOrganization): Record<string, unknown> {
  const target = organizationUrn(acl.organization_id);
  return {
    role: acl.role,
    roleAssignee: `urn:li:person:${acl.person_id}`,
    organizationalTarget: target,
    state: acl.state,
    ...(org ? { "organizationalTarget~": organizationToApi(org) } : {}),
  };
}

function statisticsTimeRange(query: string | undefined): { start: number; end: number } {
  const text = query ?? "";
  const start = Number(/start:(\d+)/.exec(text)?.[1] ?? 0);
  const end = Number(/end:(\d+)/.exec(text)?.[1] ?? 0);
  if (start > 0 && end > start) return { start, end };
  const now = Date.now();
  return { start: now - 86400000, end: now };
}

export function identityRoutes(ctx: RouteContext): void {
  const { app, store } = ctx;
  const ls = getLinkedInStore(store);

  const authUser = (c: Context) => {
    const header = c.req.header("Authorization") ?? "";
    const token = header.replace(/^Bearer\s+/i, "").trim();
    const record = ls.accessTokens.findOneBy("token", token);
    if (!record || record.revoked || record.expires_at <= Date.now()) return null;
    return ls.users.findOneBy("person_id", record.person_id) ?? null;
  };

  app.get("/v2/userinfo", (c) => {
    const user = authUser(c);
    if (!user) return unauthorized(c);
    return c.json(userinfo(user));
  });

  app.get("/v2/me", (c) => {
    const user = authUser(c);
    if (!user) return unauthorized(c);
    return c.json(meResponse(user));
  });

  app.get("/rest/organizationsLookup", (c) => {
    const ids = parseRestliList(c.req.query("ids"));
    const vanity = c.req.query("vanityName");
    let orgs = ls.organizations.all();
    if (ids.length > 0)
      orgs = orgs.filter(
        (org) => ids.includes(org.organization_id) || ids.includes(organizationUrn(org.organization_id)),
      );
    if (vanity) orgs = orgs.filter((org) => org.vanity_name.toLowerCase() === vanity.toLowerCase());
    return c.json({ elements: orgs.map(organizationToApi), ...restliPaging(orgs.length, 0, orgs.length || 10) });
  });

  app.get("/rest/organizations/:id", (c) => {
    const org = ls.organizations.findOneBy("organization_id", c.req.param("id"));
    if (!org) return c.json({ message: "Organization not found", status: 404 }, 404);
    return c.json(organizationToApi(org));
  });

  app.get("/rest/organizations", (c) => {
    const ids = parseRestliList(c.req.query("ids"));
    const vanity = c.req.query("vanityName");
    let orgs = ls.organizations.all();
    if (ids.length > 0)
      orgs = orgs.filter(
        (org) => ids.includes(org.organization_id) || ids.includes(organizationUrn(org.organization_id)),
      );
    if (vanity) orgs = orgs.filter((org) => org.vanity_name.toLowerCase() === vanity.toLowerCase());
    if (c.req.query("ids")) {
      const results = Object.fromEntries(orgs.map((org) => [org.organization_id, organizationToApi(org)]));
      return c.json({ statuses: {}, results, errors: {} });
    }
    return c.json({ elements: orgs.map(organizationToApi), ...restliPaging(orgs.length, 0, orgs.length || 10) });
  });

  app.get("/v2/organizations/:id", (c) => {
    const org = ls.organizations.findOneBy("organization_id", c.req.param("id"));
    if (!org) return c.json({ message: "Organization not found", status: 404 }, 404);
    return c.json(organizationToApi(org));
  });

  app.get("/v2/organizations", (c) => {
    const vanity = c.req.query("vanityName");
    const orgs = vanity
      ? ls.organizations.all().filter((org) => org.vanity_name.toLowerCase() === vanity.toLowerCase())
      : ls.organizations.all();
    return c.json({ elements: orgs.map(organizationToApi), ...restliPaging(orgs.length, 0, orgs.length || 10) });
  });

  const aclHandler = (c: Context, legacy: boolean) => {
    const q = c.req.query("q");
    const role = c.req.query("role");
    const state = c.req.query("state");
    const organization = c.req.query("organization") ?? c.req.query("organizationalEntity");
    let rows = ls.organizationAcls.all();
    if (q === "roleAssignee") rows = rows.filter((acl) => acl.person_id === authUser(c)?.person_id);
    if (organization) {
      const orgId = organization.replace(/^urn:li:organization:/, "");
      rows = rows.filter((acl) => acl.organization_id === orgId);
    }
    if (role) rows = rows.filter((acl) => acl.role === role);
    if (state) rows = rows.filter((acl) => acl.state === state);
    const start = parseBoundedInt(c.req.query("start"), 0, 0, 100000);
    const count = parseBoundedInt(c.req.query("count"), 10, 1, 100);
    const page = rows.slice(start, start + count);
    return c.json({
      elements: page.map((acl) =>
        legacy ? aclToLegacy(acl, ls.organizations.findOneBy("organization_id", acl.organization_id)) : aclToRest(acl),
      ),
      ...restliPaging(rows.length, start, count),
    });
  };

  app.get("/rest/organizationAcls", (c) => aclHandler(c, false));
  app.get("/v2/organizationAcls", (c) => aclHandler(c, true));
  app.get("/v2/organizationalEntityAcls", (c) => aclHandler(c, true));

  app.get("/v2/organizationPageStatistics", (c) => {
    const timeRange = statisticsTimeRange(c.req.query("timeIntervals"));
    return c.json({
      elements: [
        {
          organization: c.req.query("organization"),
          timeRange,
          totalPageStatistics: {
            views: {
              allPageViews: { pageViews: 12 },
              allDesktopPageViews: { pageViews: 8 },
              allMobilePageViews: { pageViews: 4 },
            },
          },
        },
      ],
      ...restliPaging(1, 0, 10),
    });
  });

  app.get("/v2/organizationalEntityFollowerStatistics", (c) => {
    const organization = c.req.query("organizationalEntity") ?? "";
    const org = ls.organizations.findOneBy("organization_id", organization.replace(/^urn:li:organization:/, ""));
    return c.json({
      elements: [
        {
          organizationalEntity: organization,
          followerCountsByAssociationType: [
            { associationType: "EMPLOYEE", followerCounts: { organicFollowerCount: 0, paidFollowerCount: 0 } },
          ],
          followerCountsBySeniority: [],
          followerCountsByIndustry: [],
          followerCountsByCompanySize: [],
          followerCountsByFunction: [],
          followerCountsByGeoCountry: [],
          followerCounts: { organicFollowerCount: org?.follower_count ?? 0, paidFollowerCount: 0 },
          followerGains: { organicFollowerGain: 1, paidFollowerGain: 0 },
          timeRange: statisticsTimeRange(c.req.query("timeIntervals")),
        },
      ],
      ...restliPaging(1, 0, 10),
    });
  });

  app.get("/v2/organizationalEntityShareStatistics", (c) => {
    const organization = c.req.query("organizationalEntity") ?? "";
    const requestedShares = parseRestliList(c.req.query("shares"));
    const posts = ls.posts
      .all()
      .filter((post) => post.author === organization)
      .filter((post) => requestedShares.length === 0 || requestedShares.includes(post.urn));
    const elements =
      requestedShares.length > 0
        ? posts.map((post) => ({
            organizationalEntity: organization,
            share: post.urn,
            totalShareStatistics: {
              shareCount: 1,
              shareMentionsCount: 0,
              commentCount: ls.comments.all().filter((comment) => comment.root_urn === post.urn).length,
              likeCount: ls.reactions.all().filter((reaction) => reaction.root === post.urn).length,
              clickCount: 0,
              impressionCount: 0,
              engagement: 0,
            },
          }))
        : [
            {
              organizationalEntity: organization,
              totalShareStatistics: {
                shareCount: posts.length,
                shareMentionsCount: 0,
                commentCount: ls.comments.count(),
                likeCount: ls.reactions.count(),
                clickCount: 0,
                impressionCount: 0,
                engagement: 0,
              },
              ...(c.req.query("timeIntervals") ? { timeRange: statisticsTimeRange(c.req.query("timeIntervals")) } : {}),
            },
          ];
    return c.json({ elements, ...restliPaging(elements.length, 0, 10) });
  });
}
