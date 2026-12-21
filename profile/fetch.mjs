// Reads public GitHub data for the user in config.json and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. Without it, prints a message and exits cleanly (render will use sample data).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('fetch: no GITHUB_TOKEN set, skipping. Cards will render with sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GraphQL error: ${JSON.stringify(json.errors ?? json)}`);
  return json.data;
}

const login = config.username;

const main = await gql(
  `query($login: String!) {
    user(login: $login) {
      login name avatarUrl(size: 256) createdAt
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      repositories(ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, first: 100,
                   orderBy: { field: PUSHED_AT, direction: DESC }) {
        totalCount
        nodes {
          name stargazerCount url
          primaryLanguage { name color }
          languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name color } }
          }
        }
      }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }`,
  { login },
);

const user = main.user;
if (!user) throw new Error(`User ${login} not found`);

// All-time commit / contribution totals: one contributionsCollection per year.
const years = user.contributionsCollection.contributionYears;
const yearFields = years
  .map((y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") {
      totalCommitContributions restrictedContributionsCount contributionCalendar { totalContributions } }`)
  .join('\n');
const perYear = years.length
  ? (await gql(`query($login: String!) { user(login: $login) { ${yearFields} } }`, { login })).user
  : {};

let commits = 0;
let allTimeContributions = 0;
for (const y of years) {
  commits += perYear[`y${y}`].totalCommitContributions;
  allTimeContributions += perYear[`y${y}`].contributionCalendar.totalContributions;
}

const repos = user.repositories.nodes;
const stars = repos.reduce((s, r) => s + r.stargazerCount, 0);

const langs = {};
for (const r of repos) {
  for (const e of r.languages.edges) {
    const l = (langs[e.node.name] ??= { name: e.node.name, color: e.node.color, size: 0 });
    l.size += e.size;
  }
}

const days = user.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);

const data = {
  fetchedAt: new Date().toISOString(),
  login: user.login,
  name: user.name,
  avatarUrl: user.avatarUrl,
  createdAt: user.createdAt,
  followers: user.followers.totalCount,
  stats: {
    commits,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: user.repositories.totalCount,
  },
  allTimeContributions,
  languages: Object.values(langs).sort((a, b) => b.size - a.size),
  repos: repos.map((r) => ({ name: r.name, stars: r.stargazerCount, language: r.primaryLanguage?.name ?? null, color: r.primaryLanguage?.color ?? null })),
  calendar: {
    total: user.contributionsCollection.contributionCalendar.totalContributions,
    days: days.map((d) => ({ date: d.date, count: d.contributionCount })),
  },
};

const dataDir = path.join(dir, 'data');
await mkdir(dataDir, { recursive: true });
await writeFile(path.join(dataDir, 'github.json'), JSON.stringify(data, null, 2));

// Avatar for the header (optional).
try {
  const img = await fetch(user.avatarUrl);
  if (img.ok) await writeFile(path.join(dataDir, 'avatar.png'), Buffer.from(await img.arrayBuffer()));
} catch (e) {
  console.warn('fetch: could not download avatar:', e.message);
}

console.log(`fetch: saved data for ${user.login} — ${commits} commits, ${data.stats.repos} repos, ${data.calendar.total} contributions in the last year.`);
