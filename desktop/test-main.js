const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStaticServer } = require('./static-server');

const TEST_PROFILE = '/tmp/testenv/desktop-test-profile';

const PORT = 58322;
const PUBLIC_DIR = path.join(__dirname, 'public');
const LOCAL_KEY = 'studious-ai:offline:v1';

function waitForWin(win, fn, timeoutMs, label) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      let ok = false;
      try {
        ok = await win.webContents.executeJavaScript(fn);
      } catch {
        ok = false;
      }
      if (ok) return resolve();
      if (Date.now() - started > timeoutMs) {
        return reject(new Error(`Timed out waiting for ${label}`));
      }
      setTimeout(tick, 100);
    };
    tick();
  });
}

function evalWin(win, expression) {
  return win.webContents.executeJavaScript(expression);
}

async function saveScreenshot(win, file) {
  const image = await win.webContents.capturePage();
  fs.writeFileSync(file, image.toPNG());
}

(async () => {
  app.setPath('userData', TEST_PROFILE);
  fs.rmSync(TEST_PROFILE, { recursive: true, force: true });
  await app.whenReady();

  const server = createStaticServer(PUBLIC_DIR, `http://127.0.0.1:${PORT}`);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', resolve);
  });

  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.on('did-fail-load', (event, code, description) => {
    console.error(`Window failed to load: ${code} ${description}`);
  });

  await new Promise((resolve, reject) => {
    win.webContents.once('did-finish-load', resolve);
    win.webContents.once('did-fail-load', reject);
    win.loadURL(`http://127.0.0.1:${PORT}/`);
  });

  try {
    await waitForWin(
      win,
      "Boolean(document.getElementById('meetingCount'))",
      5000,
      'app boot'
    );

    const afterMeeting = await evalWin(
      win,
      `(async () => {
        document.getElementById('toggleMeetingForm').click();
        document.getElementById('meetingTitle').value = 'Desktop offline test';
        const next = new Date(Date.now() + 3600000);
        next.setSeconds(0, 0);
        const local = new Date(next.getTime() - next.getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16);
        document.getElementById('meetingTime').value = local;
        document.getElementById('meetingUrl').value = 'https://meet.example.com/desktop';
        document.getElementById('autoJoin').checked = true;
        document.getElementById('meetingForm').requestSubmit();
        await new Promise((resolve) => setTimeout(resolve, 800));
        return {
          meetings: document.querySelectorAll('#meetingList .item').length,
          options: [...document.querySelectorAll('#noteMeeting option')].map((o) => o.textContent),
          stored: JSON.parse(localStorage.getItem('${LOCAL_KEY}') || '{}'),
        };
      })()`
    );
    console.log('AFTER MEETING:', JSON.stringify(afterMeeting, null, 2));
    if (afterMeeting.meetings !== 1) throw new Error('meeting did not render');
    if (!afterMeeting.options.some((text) => text.includes('Desktop offline test'))) {
      throw new Error('note picker was not refreshed');
    }
    if (afterMeeting.stored.meetings.length !== 1) throw new Error('meeting was not stored locally');

    const afterNote = await evalWin(
      win,
      `(async () => {
        document.getElementById('noteContent').value = 'Desktop note works offline';
        document.getElementById('noteForm').requestSubmit();
        await new Promise((resolve) => setTimeout(resolve, 800));
        return {
          notes: document.querySelectorAll('#noteList .item').length,
          stored: JSON.parse(localStorage.getItem('${LOCAL_KEY}') || '{}'),
        };
      })()`
    );
    console.log('AFTER NOTE:', JSON.stringify(afterNote, null, 2));
    if (afterNote.notes !== 1) throw new Error('note did not render');
    if (afterNote.stored.notes.length !== 1) throw new Error('note was not stored locally');

    await win.reload();
    await waitForWin(
      win,
      "document.querySelectorAll('#meetingList .item').length === 1",
      5000,
      'meeting after reload'
    );
    await waitForWin(
      win,
      "document.querySelectorAll('#noteList .item').length === 1",
      5000,
      'note after reload'
    );

    const afterReload = await evalWin(
      win,
      `({
        meetings: document.querySelectorAll('#meetingList .item').length,
        notes: document.querySelectorAll('#noteList .item').length,
        text: document.querySelector('#meetingList').textContent + ' ' + document.querySelector('#noteList').textContent,
      })`
    );
    console.log('AFTER RELOAD:', JSON.stringify(afterReload, null, 2));
    if (afterReload.meetings !== 1 || afterReload.notes !== 1) {
      throw new Error('local data did not survive a reload');
    }
    if (!afterReload.text.includes('Desktop offline test') || !afterReload.text.includes('Desktop note works offline')) {
      throw new Error('reload is missing the saved data');
    }

    await saveScreenshot(win, '/tmp/desktop-test.png');
    console.log('DESKTOP_TEST_PASS');
    server.close();
    app.quit();
  } catch (error) {
    console.error('DESKTOP_TEST_FAIL:', error);
    try {
      await saveScreenshot(win, '/tmp/desktop-test-fail.png');
    } catch {
      /* ignore */
    }
    server.close();
    app.quit();
    process.exitCode = 1;
  }
})();