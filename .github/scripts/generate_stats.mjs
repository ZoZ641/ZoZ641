import fs from 'node:fs';
import path from 'node:path';

const GRAPHQL_URL = 'https://api.github.com/graphql';
const ASSETS_DIR = path.resolve(process.cwd(), 'assets');
const STATS_PATH = path.join(ASSETS_DIR, 'stats.svg');
const LANGS_PATH = path.join(ASSETS_DIR, 'languages.svg');

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNumber(num) {
  return new Intl.NumberFormat('en-US').format(num);
}

async function graphql(token, query, variables = {}) {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'zoz641-github-stats-generator',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`GitHub GraphQL HTTP ${response.status}: ${body}`);
  }

  const json = await response.json();
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  return json.data;
}

async function fetchStats(token) {
  const viewerData = await graphql(
    token,
    `
      query ViewerOverview {
        viewer {
          login
          name
          createdAt
          pullRequests {
            totalCount
          }
          issues {
            totalCount
          }
        }
      }
    `
  );

  const viewer = viewerData.viewer;
  const startYear = new Date(viewer.createdAt).getUTCFullYear();
  const currentYear = new Date().getUTCFullYear();

  let totalContributions = 0;
  let totalCommits = 0;

  for (let year = startYear; year <= currentYear; year += 1) {
    const from = `${year}-01-01T00:00:00Z`;
    const to = `${year}-12-31T23:59:59Z`;
    const contribData = await graphql(
      token,
      `
        query YearlyContributions($from: DateTime!, $to: DateTime!) {
          viewer {
            contributionsCollection(from: $from, to: $to) {
              totalCommitContributions
              restrictedContributionsCount
              contributionCalendar {
                totalContributions
              }
            }
          }
        }
      `,
      { from, to }
    );

    const col = contribData.viewer.contributionsCollection;
    totalContributions += col.contributionCalendar.totalContributions;
    totalCommits += col.totalCommitContributions + col.restrictedContributionsCount;
  }

  let cursor = null;
  let hasNextPage = true;
  let repoCount = 0;
  let totalStars = 0;
  const languageTotals = new Map();

  while (hasNextPage) {
    const repoData = await graphql(
      token,
      `
        query AccessibleRepos($cursor: String) {
          viewer {
            repositories(
              first: 100
              after: $cursor
              ownerAffiliations: [OWNER, COLLABORATOR]
              isFork: false
            ) {
              pageInfo {
                hasNextPage
                endCursor
              }
              nodes {
                stargazerCount
                owner {
                  login
                }
                languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
                  edges {
                    size
                    node {
                      name
                      color
                    }
                  }
                }
              }
            }
          }
        }
      `,
      { cursor }
    );

    const repos = repoData.viewer.repositories;
    for (const repo of repos.nodes) {
      repoCount += 1;
      if (repo.owner?.login === viewer.login) {
        totalStars += repo.stargazerCount;
      }
      for (const edge of repo.languages.edges) {
        const langName = edge.node.name;
        const langColor = edge.node.color || '#70A5FD';
        const prev = languageTotals.get(langName) || { name: langName, size: 0, color: langColor };
        prev.size += edge.size;
        languageTotals.set(langName, prev);
      }
    }

    hasNextPage = repos.pageInfo.hasNextPage;
    cursor = repos.pageInfo.endCursor;
  }

  const totalBytes = Array.from(languageTotals.values()).reduce((sum, item) => sum + item.size, 0);
  const topLanguages = Array.from(languageTotals.values())
    .sort((a, b) => b.size - a.size)
    .slice(0, 8)
    .map((lang) => ({
      name: lang.name,
      color: lang.color,
      size: lang.size,
      percent: totalBytes > 0 ? (lang.size / totalBytes) * 100 : 0,
    }));

  return {
    displayName: viewer.name || viewer.login,
    totalContributions,
    totalCommits,
    repoCount,
    pullRequests: viewer.pullRequests.totalCount,
    totalStars,
    topLanguages,
    updatedDate: new Date().toISOString().slice(0, 10),
  };
}

function renderCardShell(title, pillText, bodySvg, footerText) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 195" width="460" height="195" role="img" aria-label="${escapeXml(title)}">
  <defs>
    <style>
      .title { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; font-size: 16px; font-weight: 700; fill: #70A5FD; }
      .pill { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; font-size: 10.5px; font-weight: 600; fill: #38BDF8; }
      .label { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; font-size: 12.5px; font-weight: 500; fill: #A9B1D6; }
      .val { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; font-size: 13px; font-weight: 700; fill: #FFFFFF; }
      .lang-name { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; font-size: 11.5px; font-weight: 500; fill: #C0CAF5; }
      .lang-pct { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; font-size: 11.5px; font-weight: 600; fill: #7AA2F7; }
      .footer { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; font-size: 10px; font-weight: 500; fill: #565F89; }
    </style>
  </defs>
  <rect x="0.5" y="0.5" width="459" height="194" rx="8" fill="#1A1B27" stroke="#292E42" />
  <text x="22" y="31" class="title">${escapeXml(title)}</text>
  <rect x="332" y="16" width="106" height="20" rx="10" fill="#24283B" stroke="#292E42" />
  <text x="385" y="29.5" text-anchor="middle" class="pill">${escapeXml(pillText)}</text>
  ${bodySvg}
  <text x="22" y="182" class="footer">${escapeXml(footerText)}</text>
</svg>
`;
}

function renderStatsSvg(stats) {
  const rows = [
    {
      label: 'Total Contributions',
      value: formatNumber(stats.totalContributions),
      icon: '<path d="M8 2a6 6 0 1 0 6 6A6 6 0 0 0 8 2Zm.75 3.25v2.5h2.25v1.5H7.25V5.25h1.5Z" fill="#38BDF8" />',
    },
    {
      label: 'Total Commits',
      value: formatNumber(stats.totalCommits),
      icon: '<path d="M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM1 7.25h3.1a4 4 0 0 1 7.8 0H15v1.5h-3.1a4 4 0 0 1-7.8 0H1v-1.5Z" fill="#BF91F3" />',
    },
    {
      label: 'Repositories (Public + Private)',
      value: formatNumber(stats.repoCount),
      icon: '<path d="M3 2.5A1.5 1.5 0 0 1 4.5 1h8A1.5 1.5 0 0 1 14 2.5v11a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 3 13.5v-11Zm2 0v9h7v-9H5Z" fill="#38BDF8" />',
    },
    {
      label: 'Pull Requests',
      value: formatNumber(stats.pullRequests),
      icon: '<path d="M5 3.25a1.75 1.75 0 1 1-1.5 1.73v6.04a1.75 1.75 0 1 1-1.5 0V4.98A1.75 1.75 0 0 1 5 3.25Zm7 5.77V5.5A1.5 1.5 0 0 0 10.5 4H9v1.5l-2.5-2L9 1.5V3h1.5A3 3 0 0 1 13.5 5.5v3.52a1.75 1.75 0 1 1-1.5 0Z" fill="#BF91F3" />',
    },
    {
      label: 'Stars Earned',
      value: formatNumber(stats.totalStars),
      icon: '<path d="M8 1.5l1.95 3.95 4.35.63-3.15 3.07.74 4.33L8 11.43l-3.89 2.05.74-4.33L1.7 6.08l4.35-.63L8 1.5Z" fill="#FBBF24" />',
    },
  ];

  const rowsSvg = rows
    .map((row, idx) => {
      const y = 58 + idx * 23;
      return `<g transform="translate(22, ${y - 12})">${row.icon}</g>
  <text x="45" y="${y}" class="label">${escapeXml(row.label)}</text>
  <text x="438" y="${y}" text-anchor="end" class="val">${escapeXml(row.value)}</text>`;
    })
    .join('\n  ');

  return renderCardShell(
    `${stats.displayName}'s GitHub Stats`,
    'Public + Private',
    rowsSvg,
    `Updated ${stats.updatedDate} UTC`
  );
}

function renderLanguagesSvg(stats) {
  const barWidth = 416;
  const barX = 22;
  const barY = 50;
  const topSum = stats.topLanguages.reduce((sum, l) => sum + l.percent, 0) || 100;

  let currentX = barX;
  const segments = stats.topLanguages
    .map((lang, idx) => {
      const width =
        idx === stats.topLanguages.length - 1
          ? Math.max(0, barX + barWidth - currentX)
          : (lang.percent / topSum) * barWidth;
      const seg = `<rect x="${currentX.toFixed(2)}" y="${barY}" width="${width.toFixed(2)}" height="10" fill="${escapeXml(lang.color)}" />`;
      currentX += width;
      return seg;
    })
    .join('\n    ');

  const legend = stats.topLanguages
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = col === 0 ? 22 : 240;
      const y = 84 + row * 22;
      return `<circle cx="${x + 5}" cy="${y - 4}" r="4.5" fill="${escapeXml(lang.color)}" />
  <text x="${x + 16}" y="${y}" class="lang-name">${escapeXml(lang.name)}</text>
  <text x="${x + 195}" y="${y}" text-anchor="end" class="lang-pct">${lang.percent.toFixed(1)}%</text>`;
    })
    .join('\n  ');

  const body = `<defs>
    <clipPath id="barClip">
      <rect x="${barX}" y="${barY}" width="${barWidth}" height="10" rx="5" />
    </clipPath>
  </defs>
  <rect x="${barX}" y="${barY}" width="${barWidth}" height="10" rx="5" fill="#24283B" />
  <g clip-path="url(#barClip)">
    ${segments}
  </g>
  ${legend}`;

  return renderCardShell(
    'Most Used Languages',
    'Public + Private',
    body,
    `Updated ${stats.updatedDate} UTC`
  );
}

function renderPlaceholderCards() {
  const msg = `<text x="22" y="84" class="label">Pending first GitHub Actions run.</text>
  <text x="22" y="108" class="label">1. Add repository secret ACCESS_TOKEN (repo + read:user)</text>
  <text x="22" y="132" class="label">2. Run "Update GitHub Stats" in the Actions tab</text>`;

  return {
    statsSvg: renderCardShell(
      "Zeyad Hassan's GitHub Stats",
      'Public + Private',
      msg,
      'Awaiting initial workflow sync'
    ),
    langsSvg: renderCardShell(
      'Most Used Languages',
      'Public + Private',
      msg,
      'Awaiting initial workflow sync'
    ),
  };
}

async function main() {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  if (process.argv.includes('--placeholder')) {
    const { statsSvg, langsSvg } = renderPlaceholderCards();
    fs.writeFileSync(STATS_PATH, statsSvg, 'utf8');
    fs.writeFileSync(LANGS_PATH, langsSvg, 'utf8');
    console.log('Generated placeholder assets/stats.svg and assets/languages.svg');
    return;
  }

  const token = process.env.ACCESS_TOKEN;
  if (!token) {
    console.error(
      'Missing ACCESS_TOKEN environment variable.\n' +
        'Create a GitHub Classic PAT with `repo` and `read:user` scopes, save it as the repository secret `ACCESS_TOKEN`, and re-run the workflow.'
    );
    process.exit(1);
  }

  const stats = await fetchStats(token);
  fs.writeFileSync(STATS_PATH, renderStatsSvg(stats), 'utf8');
  fs.writeFileSync(LANGS_PATH, renderLanguagesSvg(stats), 'utf8');
  console.log('Successfully generated assets/stats.svg and assets/languages.svg');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
