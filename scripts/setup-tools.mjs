import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const BIN_DIR = path.join(ROOT_DIR, 'bin');
const SCRCPY_VERSION = '5.1';
const SCRCPY_ZIP_URL = `https://github.com/Genymobile/scrcpy/releases/download/v${SCRCPY_VERSION}/scrcpy-win64-v${SCRCPY_VERSION}.zip`;
const SCRCPY_DIR = path.join(BIN_DIR, `scrcpy-win64-v${SCRCPY_VERSION}`);
const ADB_PATH = path.join(SCRCPY_DIR, 'adb.exe');
const SERVER_PATH = path.join(SCRCPY_DIR, 'scrcpy-server');

async function main() {
  if (fs.existsSync(ADB_PATH) && fs.existsSync(SERVER_PATH)) {
    console.log(`[setup] scrcpy v${SCRCPY_VERSION} e ADB já estão prontos em: ${SCRCPY_DIR}`);
    return;
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const zipPath = path.join(BIN_DIR, `scrcpy-win64-v${SCRCPY_VERSION}.zip`);

  console.log(`[setup] Baixando scrcpy v${SCRCPY_VERSION} (inclui ADB 37 + scrcpy-server para Android 13-17)...`);
  const response = await fetch(SCRCPY_ZIP_URL, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Falha ao baixar ${SCRCPY_ZIP_URL}: HTTP ${response.status} ${response.statusText}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  fs.writeFileSync(zipPath, Buffer.from(arrayBuffer));
  console.log(`[setup] Download concluído (${(arrayBuffer.byteLength / 1024 / 1024).toFixed(1)} MB). Extraindo...`);

  if (process.platform === 'win32') {
    execSync(
      `powershell -NoProfile -Command "Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${BIN_DIR.replace(/'/g, "''")}' -Force"`,
      { stdio: 'inherit' }
    );
  } else {
    execSync(`unzip -o "${zipPath}" -d "${BIN_DIR}"`, { stdio: 'inherit' });
  }

  fs.rmSync(zipPath, { force: true });

  if (!fs.existsSync(ADB_PATH) || !fs.existsSync(SERVER_PATH)) {
    throw new Error(`Extração concluída, mas adb.exe ou scrcpy-server não foram encontrados em ${SCRCPY_DIR}`);
  }

  console.log(`[setup] Tudo pronto! ADB e scrcpy-server v${SCRCPY_VERSION} configurados com sucesso.`);
}

main().catch((err) => {
  console.error('[setup] Erro:', err);
  process.exit(1);
});
