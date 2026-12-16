import { ROLE_TEMPLATES } from '../data/mockAdminData';

/** Skills that point to each role template. Matching is by keyword, not by an AI model. */
const KEYWORDS: Record<string, Array<[label: string, pattern: RegExp]>> = {
  'full-stack': [['full stack', /full.?stack/i], ['REST API', /\brest(ful)?\b|\bapis?\b/i], ['Node.js', /\bnode(\.?js)?\b/i], ['SQL', /\bsql\b/i]],
  'mern-dev': [['MERN', /\bmern\b/i], ['MongoDB', /\bmongo(db)?\b/i], ['Express', /\bexpress(\.?js)?\b/i], ['React', /\breact\b/i]],
  frontend: [['frontend', /front.?end/i], ['HTML/CSS', /\bhtml\b|\bcss\b/i], ['JavaScript', /\bjavascript\b|\bjs\b/i], ['UI', /\bui\b|user interface/i]],
  'react-dev': [['React', /\breact(\.?js)?\b/i], ['Redux', /\bredux\b/i], ['hooks', /\bhooks?\b/i], ['TypeScript', /\btypescript\b/i]],
  'java-dev': [['Java', /\bjava\b(?!script)/i], ['Spring Boot', /spring\s*boot|\bspring\b/i], ['Hibernate', /\bhibernate\b|\bjpa\b/i]],
  'backend-dev': [['backend', /back.?end/i], ['microservices', /micro.?services?/i], ['databases', /\bdatabases?\b/i], ['REST API', /\brest(ful)?\b/i]],
  'python-dev': [['Python', /\bpython\b/i], ['Django', /\bdjango\b/i], ['Flask', /\bflask\b|\bfastapi\b/i]],
  'data-scientist': [['machine learning', /machine learning|\bml\b/i], ['statistics', /\bstatistic/i], ['data science', /data scien/i], ['pandas', /\bpandas\b|\bnumpy\b/i]],
  'data-analyst': [['data analysis', /data analy/i], ['Excel', /\bexcel\b/i], ['Power BI / Tableau', /power\s*bi|tableau/i], ['dashboards', /\bdashboards?\b/i]],
  'data-engineer': [['data engineering', /data engineer/i], ['ETL', /\betl\b|pipelines?/i], ['Spark', /\bspark\b|\bhadoop\b/i], ['Airflow', /\bairflow\b|\bkafka\b/i]],
  'sql-dev': [['SQL', /\bsql\b/i], ['stored procedures', /stored procedures?|pl\/?sql|t-?sql/i], ['query tuning', /query (tuning|optimi)/i], ['indexes', /\bindex(es|ing)?\b/i]],
  ase: [['associate engineer', /associate (software )?engineer|\bfreshers?\b|graduate/i], ['DSA', /data structures?|algorithms?|\bdsa\b/i], ['OOP', /\boops?\b|object.?oriented/i]],
};

export function matchTemplates(description: string) {
  return ROLE_TEMPLATES
    .map(role => ({ role, matched: (KEYWORDS[role.id] ?? []).filter(([, pattern]) => pattern.test(description)).map(([label]) => label) }))
    .filter(result => result.matched.length > 0)
    .sort((a, b) => b.matched.length - a.matched.length)
    .slice(0, 3);
}
