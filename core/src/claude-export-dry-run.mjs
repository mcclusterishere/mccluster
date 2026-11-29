#!/usr/bin/env node
/* Dry run of a Claude export through the context-ingest contract. Reads local files only; writes a report and
 * the would-be envelopes to --out (default: a file beside nothing, printed summary only). Never sends anything.
 *
 *   node src/claude-export-dry-run.mjs --org <uuid> --conversations path/to/conversations.json --project <uuid|name> [--projects projects.json]
 *   node src/claude-export-dry-run.mjs --org <uuid> --conversations path/to/conversations.json --ids <uuid,uuid>
 *   node src/claude-export-dry-run.mjs --org <uuid> --jsonl path/to/fixture.jsonl --ids <uuid>
 *   add --out report.json to write the full report (envelopes included) for review */
import { readFileSync, writeFileSync } from 'node:fs';
import { dryRun, DryRunError } from './context/claude-export-adapter.mjs';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : null;
}

try {
  if (process.argv.includes('--send') || process.argv.includes('--all')) {
    throw new DryRunError('not_offered', 'this tool only dry-runs a selection; sending and full-account import are not offered');
  }
  const conversationsPath = arg('conversations');
  const jsonlPath = arg('jsonl');
  const input = {
    conversationsText: conversationsPath ? readFileSync(conversationsPath, 'utf8') : null,
    jsonlText: jsonlPath ? readFileSync(jsonlPath, 'utf8') : null,
    projectsText: arg('projects') ? readFileSync(arg('projects'), 'utf8') : null,
  };
  const report = dryRun(input, {
    orgId: arg('org'),
    accountLabel: arg('account') || 'default',
    project: arg('project'),
    conversationIds: arg('ids') ? arg('ids').split(',').map((s) => s.trim()).filter(Boolean) : null,
    sourceFile: conversationsPath || jsonlPath,
  });
  if (arg('out')) writeFileSync(arg('out'), JSON.stringify(report, null, 2), { mode: 0o600 });
  const { envelopes, ...summary } = report;
  summary.conversations = summary.conversations.map(({ redaction_log, ...rest }) => rest);
  console.log(JSON.stringify({ ...summary, envelopes_written_to: arg('out') || null }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error.code || 'error', error: error.message }));
  process.exitCode = 1;
}
