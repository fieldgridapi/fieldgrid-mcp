import { z } from 'zod';

const list = (desc) => z.array(z.string().min(1)).min(1).describe(desc);
const optList = (desc) => z.array(z.string().min(1)).optional().describe(desc);
const int = (desc, min = 0, max) => {
  let s = z.number().int().min(min);
  if (max !== undefined) s = s.max(max);
  return s.optional().describe(desc);
};
const bool = (desc) => z.boolean().optional().describe(desc);
const str = (desc) => z.string().min(1).optional().describe(desc);
const rating = (desc) => z.number().int().min(1).max(5).optional().describe(desc);

/** Arguments every tool accepts (spend cap, timeout, response size). */
export const commonShape = {
  maxTotalChargeUsd: z
    .number()
    .positive()
    .max(50)
    .optional()
    .describe(
      'Hard spend cap in USD for this single call (Apify stops the run when reached). Default 0.25 (or FIELDGRID_DEFAULT_MAX_CHARGE_USD).',
    ),
  maxItems: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .describe(
      'Maximum dataset items returned to you (default 50). Trims the response only; cost is bounded by maxTotalChargeUsd.',
    ),
  timeoutSecs: z
    .number()
    .int()
    .min(10)
    .max(300)
    .optional()
    .describe('Run timeout in seconds (default 120, max 300 for synchronous runs).'),
};

const pass = (args, keys) => Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));

/**
 * Tool catalogue. `slug` is the Apify API form (owner~name); `pricing` lists the
 * pay-per-event prices in USD so users can see costs before they run anything.
 */
export const ALL_TOOLS = [
  {
    name: 'shopify_store_intel',
    slug: 'fieldgrid~shopify-store-intelligence',
    title: 'Shopify Store Intelligence',
    summary: 'Store leads: business emails, phones, socials, 40+ detected apps/pixels, and products',
    description:
      'Analyse Shopify stores from their domain: business emails, phone numbers, social links, 40+ detected apps and tracking pixels, theme, catalogue stats and optionally the full product list with variants and prices. Use for lead generation, competitor research and tech-stack detection. Cost: $0.005 per store profile + $0.0005 per product (+$0.001 per run).',
    pricing: [
      ['apify-actor-start', 0.001, 'Run start'],
      ['store-profile', 0.005, 'Store profile & leads'],
      ['product-item', 0.0005, 'Product item'],
    ],
    shape: {
      storeUrls: list("Shopify store domains or URLs, e.g. 'allbirds.com' or 'https://bombas.com'."),
      mode: z
        .enum(['both', 'store_profile', 'products'])
        .optional()
        .describe("'store_profile' = leads only (cheapest), 'products' = catalogue only, 'both' (default)."),
      maxProductsPerStore: int('Max products per store (default 100, 0 = up to 5000).', 0, 5000),
      collectionHandle: str("Only products in this collection handle, e.g. 'mens-shoes'."),
      includeContactPages: bool('Also read contact/privacy pages to find emails and phones (default true).'),
    },
    buildInput: (a) =>
      pass(a, ['storeUrls', 'mode', 'maxProductsPerStore', 'collectionHandle', 'includeContactPages']),
  },
  {
    name: 'google_ads_transparency',
    slug: 'fieldgrid~google-ads-transparency-scraper',
    title: 'Google Ads Transparency Scraper',
    summary: 'Competitor Google Ads text/image/video creatives and advertiser profiles',
    description:
      "Fetch a competitor's live Google ads (text, image, video) and advertiser profiles from the Google Ads Transparency Center by domain or advertiser ID, with region and format filters. Cost: $0.002 per ad + $0.003 per advertiser profile (+$0.001 per run). Provide advertiserDomains or advertiserIds.",
    pricing: [
      ['apify-actor-start', 0.001, 'Run start'],
      ['ad-item', 0.002, 'Ad creative'],
      ['advertiser-profile', 0.003, 'Advertiser profile'],
    ],
    shape: {
      advertiserDomains: optList("Domains to analyse, e.g. 'shopify.com', 'nike.com'."),
      advertiserIds: optList("Advertiser IDs (start with 'AR') or advertiser URLs from adstransparency.google.com."),
      region: str("ISO country code such as 'US', 'GB', 'NL', or 'anywhere' (default)."),
      format: z.enum(['ALL', 'TEXT', 'IMAGE', 'VIDEO']).optional().describe('Creative format filter (default ALL).'),
      maxAdsPerAdvertiser: int('Max ads per advertiser (default 50, max 1000).', 1, 1000),
      maxAdvertisersPerDomain: int('Max advertiser entities per domain (default 3, max 10).', 1, 10),
      includeCreativeDetails: bool('One extra request per ad for all variations and per-country dates (slower).'),
    },
    validate: (a) =>
      !a.advertiserDomains?.length && !a.advertiserIds?.length
        ? 'Provide at least one of advertiserDomains or advertiserIds.'
        : null,
    buildInput: (a) =>
      pass(a, [
        'advertiserDomains',
        'advertiserIds',
        'region',
        'format',
        'maxAdsPerAdvertiser',
        'maxAdvertisersPerDomain',
        'includeCreativeDetails',
      ]),
  },
  {
    name: 'shopify_app_store',
    slug: 'fieldgrid~shopify-app-store-scraper',
    title: 'Shopify App Store Scraper',
    summary: 'Shopify App Store profiles, pricing plans and merchant reviews',
    description:
      'Scrape apps.shopify.com: app profiles (developer, rating, pricing plans, categories) and merchant reviews, by app slug/URL or by search query. Good for competitor and market research. Cost: $0.005 per app profile + $0.00015 per review (+$0.001 per run).',
    pricing: [
      ['apify-actor-start', 0.001, 'Run start'],
      ['app-profile', 0.005, 'App profile'],
      ['review-item', 0.00015, 'Review'],
    ],
    shape: {
      appUrlsOrSlugs: optList("App slugs or URLs, e.g. 'klaviyo-email-marketing' or 'https://apps.shopify.com/judgeme'."),
      searchQueries: optList("Search queries, e.g. 'email marketing'; found apps are scraped too."),
      maxAppsPerSearch: int('Apps to take per search query (default 20, max 200).', 1, 200),
      mode: z.enum(['both', 'app_profile', 'reviews']).optional().describe("What to extract (default 'both')."),
      maxReviewsPerApp: int('Max reviews per app (default 50, max 2000).', 1, 2000),
      sortBy: z.enum(['newest', 'relevance']).optional().describe("Review order (default 'newest')."),
    },
    validate: (a) =>
      !a.appUrlsOrSlugs?.length && !a.searchQueries?.length
        ? 'Provide at least one of appUrlsOrSlugs or searchQueries.'
        : null,
    buildInput: (a) =>
      pass(a, ['appUrlsOrSlugs', 'searchQueries', 'maxAppsPerSearch', 'mode', 'maxReviewsPerApp', 'sortBy']),
  },
  {
    name: 'apple_app_store_reviews',
    slug: 'fieldgrid~apple-app-store-reviews',
    title: 'Apple App Store Reviews',
    summary: 'Apple App Store metadata and multi-country customer reviews',
    description:
      'Get iOS/macOS app metadata and customer reviews from the Apple App Store across multiple countries, filtered by star rating (use maxRating 1-2 for complaints). Cost: $0.003 per app profile + $0.00015 per review (+$0.001 per run).',
    pricing: [
      ['apify-actor-start', 0.001, 'Run start'],
      ['app-profile', 0.003, 'App profile'],
      ['review-item', 0.00015, 'Review'],
    ],
    shape: {
      appIdsOrUrls: optList("Numeric app IDs or App Store URLs, e.g. '389801252' or 'https://apps.apple.com/us/app/instagram/id389801252'."),
      searchTerms: optList('Keywords to discover apps (uses the first country).'),
      searchLimit: int('Apps per search term (default 5, max 50).', 1, 50),
      countries: optList("2-letter App Store country codes, e.g. ['us','gb','de'] (default ['us'])."),
      mode: z.enum(['both', 'app_profile', 'reviews']).optional().describe("What to extract (default 'both')."),
      sortBy: z.enum(['mostrecent', 'mosthelpful']).optional().describe("Review order (default 'mostrecent')."),
      maxReviewsPerApp: int('Max reviews per app across all countries (default 100, max 5000).', 1, 5000),
      minRating: rating('Keep reviews with at least this many stars.'),
      maxRating: rating('Keep reviews with at most this many stars (1-2 = complaints).'),
    },
    validate: (a) =>
      !a.appIdsOrUrls?.length && !a.searchTerms?.length ? 'Provide at least one of appIdsOrUrls or searchTerms.' : null,
    buildInput: (a) =>
      pass(a, [
        'appIdsOrUrls',
        'searchTerms',
        'searchLimit',
        'countries',
        'mode',
        'sortBy',
        'maxReviewsPerApp',
        'minRating',
        'maxRating',
      ]),
  },
  {
    name: 'google_play_store',
    slug: 'fieldgrid~google-play-store-scraper',
    title: 'Google Play Store Scraper',
    summary: 'Google Play app details and reviews',
    description:
      'Fetch Google Play app details (developer, ratings, installs, version, description) and user reviews per country and language, filterable by star rating. Cost: $0.002 per app profile + $0.0001 per review (+$0.001 per run).',
    pricing: [
      ['apify-actor-start', 0.001, 'Run start'],
      ['app-profile', 0.002, 'App profile'],
      ['review-item', 0.0001, 'Review'],
    ],
    shape: {
      appIds: optList("Package names or Play URLs, e.g. 'com.spotify.music'."),
      searchTerms: optList('Keywords to discover apps (uses the first country).'),
      searchLimit: int('Apps per search term (default 5, max 50).', 1, 50),
      countries: optList("2-letter country codes (default ['us'])."),
      language: str("Language code (hl), e.g. 'en', 'de', 'pt-BR' (default 'en')."),
      includeAppDetails: bool('Output one app record per app and country (default true).'),
      maxReviewsPerApp: int('Max reviews per app and country (default 100; 0 = details only).', 0, 100000),
      reviewSort: z.enum(['newest', 'relevant', 'rating']).optional().describe("Review order (default 'newest')."),
      minRating: rating('Keep reviews with at least this many stars.'),
      maxRating: rating('Keep reviews with at most this many stars (1-2 = complaints).'),
    },
    validate: (a) =>
      !a.appIds?.length && !a.searchTerms?.length ? 'Provide at least one of appIds or searchTerms.' : null,
    buildInput: (a) =>
      pass(a, [
        'appIds',
        'searchTerms',
        'searchLimit',
        'countries',
        'language',
        'includeAppDetails',
        'maxReviewsPerApp',
        'reviewSort',
        'minRating',
        'maxRating',
      ]),
  },
  {
    name: 'ats_jobs_search',
    slug: 'fieldgrid~ats-jobs-scraper',
    title: 'ATS Jobs Search (Greenhouse, Lever, Ashby)',
    summary: 'Live tech jobs and salaries from Greenhouse, Lever and Ashby boards',
    description:
      "Pull live job postings (title, department, location, remote flag, salary when published, description, apply link) straight from company Greenhouse, Lever and Ashby boards, with keyword/location filters. Company format: 'greenhouse:stripe', 'lever:palantir', 'ashby:linear' or a board URL. Cost: $0.0015 per job + $0.005 per company summary (+$0.001 per run).",
    pricing: [
      ['apify-actor-start', 0.001, 'Run start'],
      ['job-item', 0.0015, 'Job posting'],
      ['company-summary', 0.005, 'Company summary'],
    ],
    shape: {
      companies: list("Boards: 'greenhouse:stripe', 'lever:palantir', 'ashby:linear', or board URLs."),
      query: str("Match title/department/team/description; comma = OR, e.g. 'engineer, data'."),
      location: str("Location substring; comma = OR, e.g. 'remote, london'."),
      remoteOnly: bool('Only remote jobs.'),
      includeDescription: bool('Include plain-text description (default true; disable for smaller output).'),
      maxJobsPerCompany: int('Max jobs per company after filters (default 100, 0 = all up to 5000).', 0, 5000),
    },
    buildInput: (a) =>
      pass(a, ['companies', 'query', 'location', 'remoteOnly', 'includeDescription', 'maxJobsPerCompany']),
  },
  {
    name: 'ycombinator_companies',
    slug: 'fieldgrid~ycombinator-companies-founders',
    title: 'Y Combinator Companies & Founders',
    summary: 'YC companies, batches and founders',
    description:
      'List Y Combinator companies with batch, industry, team size, hiring status and (optionally) founders with bios, LinkedIn/X links, socials, open jobs and launch posts. Cost: $0.001 per company + $0.002 per company with founder details (+$0.001 per run).',
    pricing: [
      ['apify-actor-start', 0.001, 'Run start'],
      ['company', 0.001, 'Company'],
      ['company-details', 0.002, 'Company with founders/socials/jobs'],
    ],
    shape: {
      query: str("Free-text search, e.g. 'fintech', 'AI agents'."),
      batches: optList("YC batches, e.g. 'W25', 'Summer 2024', 'F25'. Empty = all."),
      industries: optList("Industries, e.g. 'Fintech', 'B2B', 'Healthcare'."),
      regions: optList("Regions, e.g. 'United States of America', 'Europe', 'India', 'Remote'."),
      statuses: z.array(z.enum(['Active', 'Acquired', 'Public', 'Inactive'])).optional().describe('Company statuses to keep.'),
      isHiring: bool('Only companies flagged as hiring.'),
      topCompany: bool("Only YC 'Top Companies'."),
      teamSizeMin: int('Minimum employees.', 0),
      teamSizeMax: int('Maximum employees.', 0),
      includeFounders: bool('Open each company page for founders, socials and jobs (default true; costs more per company).'),
    },
    buildInput: (a) =>
      ({
        ...pass(a, [
          'query',
          'batches',
          'industries',
          'regions',
          'statuses',
          'isHiring',
          'topCompany',
          'teamSizeMin',
          'teamSizeMax',
          'includeFounders',
        ]),
        // The Actor has its own cap on companies saved; keep it aligned with maxItems (default 50).
        maxItems: a.maxItems ?? 50,
      }),
  },
  {
    name: 'substack_extract',
    slug: 'fieldgrid~substack-scraper',
    title: 'Substack Scraper',
    summary: 'Substack publications, posts and comments',
    description:
      'Extract Substack newsletters: publication profiles (author, subscriber range, pricing), posts (metadata or full text) and reader comments. Start from publication URLs, post URLs or keyword search. Cost: $0.001 per publication, $0.0005 per post (or $0.001 with full content), $0.0002 per comment (+$0.001 per run).',
    pricing: [
      ['apify-actor-start', 0.001, 'Run start'],
      ['publication-profile', 0.001, 'Publication profile'],
      ['post-metadata', 0.0005, 'Post (metadata)'],
      ['post-with-content', 0.001, 'Post with full content'],
      ['comment', 0.0002, 'Comment'],
    ],
    shape: {
      startUrls: optList("Publication URLs ('https://name.substack.com'), custom domains, or post URLs."),
      searchQueries: optList("Keywords to discover newsletters, e.g. 'product management'."),
      maxPublicationsPerSearch: int('Newsletters per search query (default 5, max 50).', 1, 50),
      maxPostsPerPublication: int('Max posts per newsletter (default 20; 0 = profiles only).', 0, 100000),
      sort: z.enum(['new', 'top']).optional().describe("Post order (default 'new')."),
      postedAfter: str("ISO date, e.g. '2026-01-01'; older posts skipped."),
      includeContent: bool('Fetch full post body (billed as post-with-content).'),
      includeComments: bool('Also scrape reader comments.'),
      maxCommentsPerPost: int('Max comments per post (default 20).', 0, 5000),
      includePublicationProfile: bool('Output one publication record per newsletter (default true).'),
    },
    validate: (a) =>
      !a.startUrls?.length && !a.searchQueries?.length ? 'Provide at least one of startUrls or searchQueries.' : null,
    buildInput: (a) =>
      pass(a, [
        'startUrls',
        'searchQueries',
        'maxPublicationsPerSearch',
        'maxPostsPerPublication',
        'sort',
        'postedAfter',
        'includeContent',
        'includeComments',
        'maxCommentsPerPost',
        'includePublicationProfile',
      ]),
  },
  {
    name: 'chrome_web_store',
    slug: 'fieldgrid~chrome-web-store-scraper',
    title: 'Chrome Web Store Scraper',
    summary: 'Chrome Web Store extensions and reviews',
    description:
      'Scrape Chrome Web Store extensions (users, rating, version, permissions, developer) and user reviews by URL or keyword search; sort reviews lowest-first to collect complaints. Cost: $0.0012 per extension + $0.0001 per review (+$0.00005 per run).',
    pricing: [
      ['apify-actor-start', 0.00005, 'Run start'],
      ['extension-profile', 0.0012, 'Extension profile'],
      ['review-item', 0.0001, 'Review'],
    ],
    shape: {
      startUrls: optList('Extension detail URLs (chromewebstore.google.com/detail/...).'),
      searchQueries: optList('Keywords to discover extensions.'),
      maxResultsPerSearch: int('Extensions per search query (default 20, max 1000).', 1, 1000),
      includeReviews: bool('Also output user reviews (default false).'),
      maxReviewsPerExtension: int('Max reviews per extension (default 50).', 0, 100000),
      reviewSort: z.enum(['recent', 'relevant', 'lowest', 'highest']).optional().describe("Review order (default 'recent')."),
      language: str("Language code, e.g. 'en', 'de', or 'all' (default 'en')."),
    },
    validate: (a) =>
      !a.startUrls?.length && !a.searchQueries?.length ? 'Provide at least one of startUrls or searchQueries.' : null,
    buildInput: (a) =>
      pass(a, [
        'startUrls',
        'searchQueries',
        'maxResultsPerSearch',
        'includeReviews',
        'maxReviewsPerExtension',
        'reviewSort',
        'language',
      ]),
  },
  {
    name: 'bluesky_extract',
    slug: 'fieldgrid~bluesky-scraper',
    title: 'Bluesky Scraper',
    summary: 'Bluesky profiles, posts, followers and search',
    description:
      'Extract Bluesky data without logging in: profiles, posts, followers/follows, keyword search (supports "exact phrase", #tag, from:handle) and post threads with replies. Cost: $0.001 per profile, $0.0003 per post/reply, $0.0001 per follower (+$0.0005 per run).',
    pricing: [
      ['apify-actor-start', 0.0005, 'Run start'],
      ['profile', 0.001, 'Profile'],
      ['post', 0.0003, 'Post'],
      ['follower', 0.0001, 'Follower/follow'],
      ['reply', 0.0003, 'Reply'],
    ],
    shape: {
      handles: optList("Handles ('bsky.app', '@user.bsky.social'), DIDs or profile URLs."),
      includeProfiles: bool('Save a profile record per handle (default true).'),
      maxPostsPerProfile: int('Newest posts per profile (default 10; 0 = none).', 0, 100000),
      feedFilter: z
        .enum(['posts_no_replies', 'posts_with_replies', 'posts_and_author_threads', 'posts_with_media'])
        .optional()
        .describe("Which posts to collect (default 'posts_no_replies')."),
      includeFollowers: bool('Save followers of each profile.'),
      includeFollows: bool('Save accounts each profile follows.'),
      maxFollowersPerProfile: int('Limit for followers and for follows (default 100).', 0, 1000000),
      searchQueries: optList('Keyword search over posts.'),
      searchSort: z.enum(['top', 'latest']).optional().describe("Search order (default 'top')."),
      maxPostsPerQuery: int('Max posts per search query (default 50).', 0, 100000),
      since: str('ISO date; search only.'),
      until: str('ISO date; search only.'),
      lang: str("2-letter language code; search only, e.g. 'en'."),
      postUrls: optList('bsky.app post URLs or at:// URIs; saves the post and its replies.'),
      maxReplies: int('Max replies per post URL (default 50).', 0, 10000),
    },
    validate: (a) =>
      !a.handles?.length && !a.searchQueries?.length && !a.postUrls?.length
        ? 'Provide at least one of handles, searchQueries or postUrls.'
        : null,
    buildInput: (a) =>
      pass(a, [
        'handles',
        'includeProfiles',
        'maxPostsPerProfile',
        'feedFilter',
        'includeFollowers',
        'includeFollows',
        'maxFollowersPerProfile',
        'searchQueries',
        'searchSort',
        'maxPostsPerQuery',
        'since',
        'until',
        'lang',
        'postUrls',
        'maxReplies',
      ]),
  },
  {
    name: 'hacker_news_extract',
    slug: 'fieldgrid~hacker-news-scraper',
    title: 'Hacker News Scraper',
    summary: 'HN stories, comments and parsed Who is Hiring jobs',
    description:
      "Extract Hacker News data: full-text search (Algolia), live lists (top/new/best/ask/show/job), story threads with comments, user profiles, and the monthly 'Who is hiring?' thread parsed into job records (company, role, location, remote, salary, emails). Cost: $0.0002 per story, $0.0001 per comment, $0.0005 per user, $0.001 per job post (+$0.00005 per run).",
    pricing: [
      ['apify-actor-start', 0.00005, 'Run start'],
      ['story', 0.0002, 'Story'],
      ['comment', 0.0001, 'Comment'],
      ['user', 0.0005, 'User'],
      ['job-post', 0.001, 'Who-is-hiring job post'],
    ],
    shape: {
      searchQueries: optList("Full-text queries, e.g. 'AI agents'."),
      searchTag: z.enum(['story', 'comment', 'ask_hn', 'show_hn', 'job', 'poll']).optional().describe("Item type to search (default 'story')."),
      searchSort: z.enum(['relevance', 'date']).optional().describe("Search order (default 'relevance')."),
      dateFrom: str('ISO date; only items created on/after.'),
      dateTo: str('ISO date; only items created on/before.'),
      minPoints: int('Minimum points (default 0).', 0),
      maxItemsPerQuery: int('Max items per query (default 100).', 1, 100000),
      lists: z.array(z.enum(['top', 'new', 'best', 'ask', 'show', 'job'])).optional().describe('Live lists to fetch.'),
      maxItemsPerList: int('Stories per list (default 30, max 500).', 1, 500),
      storyUrls: optList('news.ycombinator.com/item?id=... URLs or ids; saves story plus comments.'),
      maxCommentsPerStory: int('Max comments per story (default 200).', 0, 100000),
      usernames: optList('HN usernames to look up.'),
      whoIsHiring: z
        .object({
          months: z.array(z.string()).optional().describe("'latest', 'YYYY-MM' or a thread id."),
          keywords: z.array(z.string()).optional().describe('Keep jobs mentioning ANY of these.'),
          remoteOnly: z.boolean().optional(),
          maxJobs: z.number().int().min(1).optional().describe('Max jobs per month.'),
        })
        .optional()
        .describe("Parse the 'Ask HN: Who is hiring?' thread, e.g. {months:['latest'], keywords:['rust'], maxJobs:20}."),
    },
    validate: (a) =>
      !a.searchQueries?.length && !a.lists?.length && !a.storyUrls?.length && !a.usernames?.length && !a.whoIsHiring
        ? 'Provide at least one of searchQueries, lists, storyUrls, usernames or whoIsHiring.'
        : null,
    buildInput: (a) =>
      pass(a, [
        'searchQueries',
        'searchTag',
        'searchSort',
        'dateFrom',
        'dateTo',
        'minPoints',
        'maxItemsPerQuery',
        'lists',
        'maxItemsPerList',
        'storyUrls',
        'maxCommentsPerStory',
        'usernames',
        'whoIsHiring',
      ]),
  },
];

/** Tools whose Actors are public on the Apify Store today. Only these are registered by default. */
export const PUBLIC_TOOL_NAMES = [
  'shopify_store_intel',
  'google_ads_transparency',
  'shopify_app_store',
  'apple_app_store_reviews',
  'google_play_store',
];

/** Default: the public tools. FIELDGRID_INCLUDE_PREVIEW=1 also registers Actors that are not public yet. */
export function selectTools(env = process.env) {
  const preview = ['1', 'true'].includes(String(env.FIELDGRID_INCLUDE_PREVIEW ?? '').trim().toLowerCase());
  return preview ? ALL_TOOLS : ALL_TOOLS.filter((t) => PUBLIC_TOOL_NAMES.includes(t.name));
}

export const TOOLS = selectTools(process.env);

export const TOOLS_BY_NAME = Object.fromEntries(ALL_TOOLS.map((t) => [t.name, t]));

/** Public Store URL for an Actor. */
export const storeUrlFor = (tool) => `https://apify.com/${tool.slug.replace('~', '/')}`;
