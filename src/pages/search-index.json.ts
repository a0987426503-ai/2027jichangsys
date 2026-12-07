import type { APIRoute } from 'astro';
import { formatYuan } from '../lib/lab-helpers.ts';
import { evaluatedCatalog } from '../lib/lab-ranking.ts';
import { allTwentyFourArticles, rawTopics } from '../lib/lab-store.ts';

export const GET: APIRoute = () => {
  const items = [
    ...evaluatedCatalog.map((e) => ({
      type: '品牌评测',
      title: `#${e.effectiveRank} ${e.provider.name} 2027 实测评测与推荐`,
      url: `/reviews/${e.provider.slug}/`,
      keywords: [
        e.provider.name,
        e.provider.promo_code,
        e.lineLabel,
        ...e.provider.protocols,
        formatYuan(e.entryMonthlyPrice),
      ]
        .filter(Boolean)
        .join(' '),
      snippet: e.provider.highlight_summary,
    })),
    ...rawTopics.map((t) => ({
      type: '场景专题',
      title: t.title,
      url: `/recommend/${t.slug}/`,
      keywords: t.target_keywords.join(' '),
      snippet: t.summary,
    })),
    ...allTwentyFourArticles.map((art) => ({
      type: art.groupLabel,
      title: art.doc.title,
      url: art.route,
      keywords: `${art.doc.category} ${art.doc.target_keywords.join(' ')}`,
      snippet: art.doc.summary,
    })),
  ];

  return new Response(JSON.stringify(items), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
