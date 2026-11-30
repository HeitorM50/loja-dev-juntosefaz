import fs from 'node:fs';
import path from 'node:path';

interface CaseEntry {
  id: string;
  group: string;
  description: string;
  type: string;
}

const DOC_PATH = path.resolve(process.cwd(), 'docs/casos-de-teste.md');
// tests/ = Vitest (*.test.ts); e2e/ = Playwright (*.e2e.ts, tarefa #10)
const TEST_DIRS = ['tests', 'e2e'].map((dir) => path.resolve(process.cwd(), dir));

function parseDocumentCases(markdown: string): CaseEntry[] {
  const cases: CaseEntry[] = [];
  const lines = markdown.split(/\r?\n/);

  for (const line of lines) {
    // Linhas de tabela no formato: | BASE-01 | descrição | integr. | (o grupo pode ter dígito, ex.: E2E-01)
    const match = line.match(
      /^\|\s*([A-Z][A-Z0-9]*-\d+)\s*\|\s*(.+?)\s*\|\s*([^|]+?)\s*\|$/,
    );
    if (!match) continue;

    const id = match[1].trim();
    const description = match[2].trim();
    const type = match[3].trim().toLowerCase();
    const group = id.split('-')[0];

    cases.push({ id, group, description, type });
  }

  return cases;
}

function collectTestFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];

  const result: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...collectTestFiles(fullPath));
    } else if (/\.(test|spec|e2e)\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
      result.push(fullPath);
    }
  }
  return result;
}

function extractTestedIds(testFiles: string[]): Set<string> {
  const found = new Set<string>();
  // Aceita it(...), test(...), it.skipIf(...)(...), test.skip(...), etc.
  const pattern =
    /\b(?:it|test)(?:\.[a-zA-Z]+(?:\([^)]*\))?)*\s*\(\s*(['"`])([A-Z][A-Z0-9]*-\d+)\s+—\s+/g;

  for (const file of testFiles) {
    const content = fs.readFileSync(file, 'utf-8');
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content)) !== null) {
      found.add(match[2]);
    }
  }

  return found;
}

function main(): void {
  const requestedGroups = process.argv
    .slice(2)
    .map((arg) => arg.trim().toUpperCase())
    .filter((arg) => arg.length > 0 && arg !== '--');

  const markdown = fs.readFileSync(DOC_PATH, 'utf-8');
  const allCases = parseDocumentCases(markdown);
  const allDocumentIds = new Set(allCases.map((c) => c.id));

  const automatedCases = allCases.filter((c) => c.type !== 'manual');
  const targetCases =
    requestedGroups.length > 0
      ? automatedCases.filter((c) => requestedGroups.includes(c.group))
      : automatedCases;

  if (requestedGroups.length > 0 && targetCases.length === 0) {
    console.error(
      `❌ Nenhum caso encontrado para os grupos informados: ${requestedGroups.join(', ')}`,
    );
    process.exit(1);
  }

  const testFiles = TEST_DIRS.flatMap(collectTestFiles);
  const testedIds = extractTestedIds(testFiles);

  let hasError = false;

  for (const entry of targetCases) {
    if (testedIds.has(entry.id)) {
      console.log(`✅ ${entry.id} tem teste`);
    } else {
      console.log(`❌ ${entry.id} sem teste`);
      hasError = true;
    }
  }

  // Verifica se existe algum teste com ID que não está no documento
  const unknownIds = [...testedIds]
    .filter((id) => !allDocumentIds.has(id))
    .sort();

  for (const unknownId of unknownIds) {
    console.log(
      `❌ ${unknownId} existe nos testes mas não está em docs/casos-de-teste.md`,
    );
    hasError = true;
  }

  if (hasError) {
    process.exit(1);
  }
}

main();
