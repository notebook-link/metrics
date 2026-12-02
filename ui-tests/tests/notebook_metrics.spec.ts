import { expect, test } from '@jupyterlab/galata';
import type { APIRequestContext } from '@playwright/test';

/**
 * Don't load JupyterLab webpage before running the tests.
 * This is required to ensure we capture all log messages.
 */
test.use({ autoGoto: false });

const COMMAND_EXECUTED =
  'https://schema.notebook.link/metrics/command-executed/v1';
const NOTEBOOK_KERNEL_EXECUTED =
  'https://schema.notebook.link/metrics/notebook-kernel-executed/v1';
const RUNTIME_ERROR = 'https://schema.notebook.link/metrics/runtime-error/v1';

const clearEvents = async (request: APIRequestContext) => {
  const response = await request.delete('/api/metrics-capture');
  expect(response.ok()).toBeTruthy();
};

const readEvents = async (request: APIRequestContext) => {
  const response = await request.get('/api/metrics-capture');
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as {
    events: Array<{
      data: {
        metrics?: {
          command?: string;
          description?: string;
          ename?: string;
          evalue?: string;
        };
      };
      schema_id: string;
    }>;
  };
};

test('should collect command executed metrics on the backend', async ({
  page,
  request
}) => {
  const command = 'apputils:change-theme';

  await clearEvents(request);
  await page.goto();
  await page.waitForFunction(() =>
    Boolean((window as any).jupyterapp?.commands)
  );

  await page.evaluate(
    async ({ command, theme }) => {
      await (window as any).jupyterapp.commands.execute(command, { theme });
    },
    { command, theme: 'JupyterLab Dark' }
  );

  await expect
    .poll(async () => {
      const { events } = await readEvents(request);
      const match = events.find(
        event =>
          event.schema_id === COMMAND_EXECUTED &&
          event.data.metrics?.command === command
      );
      return match?.data.metrics?.command ?? null;
    })
    .toBe(command);
});

test('should collect notebook kernel executions on the backend', async ({
  page,
  request,
  tmpPath
}) => {
  const ename = 'ValueError';
  const evalue = 'metrics ui test notebook error';

  await page.goto(`tree/${tmpPath}`);
  const filename = await page.notebook.createNew(undefined, {
    kernel: 'python3'
  });
  const notebook = {
    filename,
    filepath: `${tmpPath}/${filename}`,
    metadata: { kernelspec: { name: 'python3' } }
  };
  await clearEvents(request);
  await page.notebook.setCell(0, 'code', '1 + 1');
  await page.notebook.addCell('code', `raise ValueError('${evalue}')`);
  await page.notebook.addCell('code', '2 + 2');
  const skipped = await page.evaluate(async () => {
    const app = (window as any).jupyterapp;
    const panel = app.shell.currentWidget;
    await panel.sessionContext.ready;
    await app.commands.execute('notebook:run-all-cells');
    const reply = await panel.content.widgets[2].outputArea.future.done;
    return reply.content.status;
  });
  expect(['abort', 'aborted']).toContain(skipped);
  await page.notebook.runCell(2, true);

  await expect
    .poll(async () => {
      const { events } = await readEvents(request);
      return events
        .filter(event => event.schema_id === NOTEBOOK_KERNEL_EXECUTED)
        .map(event => event.data.metrics);
    })
    .toMatchObject([
      { success: true, notebook },
      { success: false, notebook, output_type: 'error', ename, evalue },
      { success: true, notebook }
    ]);
});

test('should collect runtime error metrics on the backend', async ({
  page,
  request
}) => {
  const description = 'metrics ui test runtime error';

  await clearEvents(request);
  await page.goto();
  await page.waitForFunction(() => Boolean((window as any).jupyterapp));

  await page.evaluate(message => {
    window.dispatchEvent(new ErrorEvent('error', { message }));
  }, description);

  await expect
    .poll(async () => {
      const { events } = await readEvents(request);
      const match = events.find(
        event =>
          event.schema_id === RUNTIME_ERROR &&
          event.data.metrics?.description === description
      );
      return match?.data.metrics?.description ?? null;
    })
    .toBe(description);
});
