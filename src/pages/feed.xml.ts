import type { APIRoute } from 'astro';
import { buildFeedXml } from '../lib/xml-feeds.ts';

export const GET: APIRoute = () => {
  return new Response(buildFeedXml(), {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
    },
  });
};
