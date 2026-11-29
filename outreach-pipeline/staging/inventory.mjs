import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';

const [repo, ref = 'refs/remotes/origin/main'] = process.argv.slice(2);
if (!repo) throw new Error('Usage: node staging/inventory.mjs <path-to-mccluster-repo> [ref]');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const commit = git('rev-parse', '--verify', ref + '^{commit}').trim();
const show = path => git('show', commit + ':' + path);
const read = path => JSON.parse(show(path));
const paths = git('ls-tree', '-r', '--name-only', commit).trim().split(/\r?\n/);
const schemaPath = paths.filter(p => /^docs\/control-plane\/evidence\/production-schema-snapshot-.*\.json$/.test(p)).sort().at(-1);
const schema = read(schemaPath);
const catalog = read('core/capabilities/catalog.json');
const domain = read('data/seo/domain-architecture.json');
const window = {};
// Execute only the trusted repo's nav definition in a context without OS or network APIs.
runInNewContext(show('js/control-room/nav.js'), { window }, { timeout: 2000 });
const controlRoutes = window.CR.nav.entries().map(({ id, label, route, renderer, group }) =>
  ({ id, label, route, renderer, group, coverage: 'navigation-only; authenticate and test operation' }));
const output = {
  commit,
  evidence: { schemaPath, schemaCapturedAt: schema.captured_at, coreCatalogVersion: catalog.catalogVersion,
    limitation: 'This is declared source and a dated schema snapshot, not evidence of live permissions or route behavior.' },
  frontend: { groups: Object.keys(domain.url_ownership ?? {}), htmlFiles: paths.filter(p => p.endsWith('.html')) },
  controlRoutes,
  coreCapabilities: catalog.capabilities.map(({ id, domain, lifecycle, execution, risk, approval, interfaces }) =>
    ({ id, domain, lifecycle, execution, risk, approval, interfaces, coverage: 'requires route and role mapping' })),
  workerRouteModules: paths.filter(p => /^workers\/mccluster\/src\//.test(p) && /(^|\/)(route[s]?|router|index)\.(m?js)$/.test(p)),
  database: {
    relations: schema.sections.relations.rows.map(([namespace, name, kind, rls, forced]) => ({ namespace, name, kind, rls, forced })),
    functions: schema.sections.functions.rows.map(([namespace, name, signature]) => ({ namespace, name, signature })),
    policies: schema.sections.policies.rows.map(([namespace, relation, name, mode, command, roles]) => ({ namespace, relation, name, mode, command, roles })),
  },
};
process.stdout.write(JSON.stringify(output, null, 2) + '\n');
