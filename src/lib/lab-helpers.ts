import type { LabArticleDoc, PlanRecord } from '../types/lab.ts';

export function formatYuan(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return '官网实时';
  }
  return Number.isInteger(value) ? `${value}元` : `${value.toFixed(2).replace(/\.?0+$/, '')}元`;
}

export function formatUnitYuan(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return '官网实时';
  }
  return `${value.toFixed(2)}元/GB`;
}

export function formatPlanDataLabel(plan: PlanRecord): string {
  if (plan.data_period === 'lifetime_quota') {
    return `${plan.data_gb}GB（永久有效）`;
  }
  if (plan.data_period === 'annual_total') {
    return `${plan.data_gb}GB（年包总额）`;
  }
  return `${plan.data_gb}GB/月`;
}

export function formatPlanCycleLabel(plan: PlanRecord): string {
  if (plan.period === 'month') return '按月订阅';
  if (plan.period === 'year') {
    return plan.data_period === 'monthly_reset' ? '月重置年付' : '年度总包';
  }
  return '不限时按量';
}

export function getShortTopicLabel(slug: string, fallbackTitle: string): string {
  const shortMap: Record<string, string> = {
    budget: '便宜月付优选',
    annual: '年付长持推荐',
    iepl: 'IEPL专线精选',
    'non-expiring': '不限时流量包',
    'high-traffic': '大流量4K高速',
    veteran: '老牌稳健机场',
    trojan: 'VLESS/Trojan',
    backup: '主备双线容灾',
  };
  return shortMap[slug] ?? fallbackTitle.slice(0, 8);
}

function countHanzi(text: string): number {
  const hits = text.match(/[\u4e00-\u9fff]/g);
  return hits ? hits.length : 0;
}

export function countPureBodyHanzi(doc: LabArticleDoc): number {
  const parts: string[] = [doc.summary, doc.core_takeaway];
  for (const sec of doc.sections) {
    parts.push(sec.heading, ...sec.paragraphs);
    if (sec.bullets) parts.push(...sec.bullets);
  }
  return countHanzi(parts.join('\n'));
}

export function flattenFullArticleText(doc: LabArticleDoc): string {
  const parts: string[] = [doc.title, doc.summary, doc.core_takeaway];
  for (const sec of doc.sections) {
    parts.push(sec.heading, ...sec.paragraphs);
    if (sec.bullets) parts.push(...sec.bullets);
    if (sec.codeBlock) parts.push(sec.codeBlock.label, sec.codeBlock.code);
  }
  parts.push(
    doc.comparisonTable.caption,
    ...doc.comparisonTable.headers,
    ...doc.comparisonTable.rows.flat(),
  );
  for (const item of doc.faq) {
    parts.push(item.question, item.answer);
  }
  return parts.join('\n');
}

export function countAllHanzi(doc: LabArticleDoc): number {
  return countHanzi(flattenFullArticleText(doc));
}
