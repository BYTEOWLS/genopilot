import assert from 'node:assert/strict';
import {PassThrough, Writable} from 'node:stream';
import test from 'node:test';
import React from 'react';
import {Box, render, Text, useInput} from 'ink';
import {SelectableList} from '../../src/ui/components/selectable-list.js';
import {pressKey, rendered} from '../wait.js';
import {ActionLine, EditPage, Page} from '../../src/ui/components/page.js';
import {HomeSuspensionStateContext, type HomeSuspension} from '../../src/ui/home-navigation.js';

// Only text these tests pass in is asserted; the page's own wording is presentation.

class TestInput extends PassThrough {
  readonly isTTY = true;
  setRawMode(): this {
    return this;
  }
  ref(): this {
    return this;
  }
  unref(): this {
    return this;
  }
}

class TestOutput extends Writable {
  readonly columns = 200;
  readonly rows = 30;
  readonly isTTY = false;
  output = '';

  override _write(chunk: string | Buffer, _encoding: BufferEncoding, callback: () => void): void {
    this.output += chunk.toString();
    callback();
  }
}

function frameOf(element: React.JSX.Element, suspension?: HomeSuspension): string {
  const output = new TestOutput();
  const instance = render(
    <HomeSuspensionStateContext.Provider value={suspension}>{element}</HomeSuspensionStateContext.Provider>,
    {stdout: output as unknown as NodeJS.WriteStream, patchConsole: false},
  );
  instance.unmount();
  return output.output.replaceAll(' ', ' ');
}

/** The entries of the page's last line, its shortcut line. */
function shortcuts(frame: string): string[] {
  const line = frame.split('\n').filter(candidate => candidate.trim().length > 0).at(-1) ?? '';
  return line.split(' · ');
}

test('lists the page shortcuts first and always adds back and home', () => {
  const entries = shortcuts(frameOf(<Page title="Title" shortcuts={['x — First', false, undefined, 'y — Second']} />));

  assert.deepEqual(entries.slice(0, 2), ['x — First', 'y — Second']);
  assert.equal(entries.length, 4);
});

test('names what Esc does, or leaves it out while nothing may be left', () => {
  const named = shortcuts(frameOf(<Page title="Title" back="Test back action" />));
  const withoutBack = shortcuts(frameOf(<Page title="Title" back={false} />));

  assert.equal(named.length, 2);
  assert.ok(named[0]?.endsWith('Test back action'));
  assert.equal(withoutBack.length, 1);
});

test('leaves the home shortcut out while a text field owns its key', () => {
  assert.equal(shortcuts(frameOf(<Page title="Title" />)).length, 2);
  assert.equal(shortcuts(frameOf(<Page title="Title" />, 'typing')).length, 1);
  assert.equal(shortcuts(frameOf(<Page title="Title" />, 'busy')).length, 2);
});

test('keeps each shortcut whole when the line wraps', () => {
  const output = new TestOutput();
  Object.defineProperty(output, 'columns', {value: 30});
  const instance = render(
    <Page title="Title" shortcuts={['a — One two three', 'b — Four five six']} />,
    {stdout: output as unknown as NodeJS.WriteStream, patchConsole: false},
  );
  instance.unmount();
  const lines = output.output.replaceAll(' ', ' ').split('\n');

  assert.ok(lines.some(line => line.includes('a — One two three')));
  assert.ok(lines.some(line => line.includes('b — Four five six')));
});

test('shows the title, detail, header, and description above the content, in that order', () => {
  const frame = frameOf(
    <Page title="Test title" detail="test detail" header={<Text>test header</Text>} description="test description">
      <Text>test content</Text>
    </Page>,
  );
  const order = ['Test title', 'test detail', 'test header', 'test description', 'test content'].map(text => frame.indexOf(text));

  assert.ok(order.every(index => index >= 0));
  assert.deepEqual([...order].sort((left, right) => left - right), order);
});

test('draws the save button after the content and marks it only when selected', () => {
  const unselected = frameOf(<EditPage title="Edit" saveLabel="Test save" saveSelected={false}><Text>row</Text></EditPage>);
  const selected = frameOf(<EditPage title="Edit" saveLabel="Test save" saveSelected><Text>row</Text></EditPage>);
  const saving = frameOf(<EditPage title="Edit" saveLabel="Test save" saveSelected saving savingLabel="Test saving"><Text>row</Text></EditPage>);

  assert.match(unselected, /^ {2}\[ Test save \]$/m);
  assert.match(selected, /^› \[ Test save \]$/m);
  assert.ok(selected.indexOf('row') < selected.indexOf('[ Test save ]'));
  assert.match(saving, /Test saving/);
  assert.doesNotMatch(saving, /\[ Test save \]/);
});

test('←/→ move along the edit page action line and stop at its ends', async context => {
  const selections: string[] = [];
  function Form({start}: {
    start: string;
  }): React.JSX.Element {
    const [selected, setSelected] = React.useState(start);
    useInput(() => {}); // The form's own keys, as every form has.
    return (
      <EditPage title="Edit" saveLabel="Test save" saveSelected={selected === 'save'} inputActive
        actions={[{
          id: 'first',
          label: 'First',
        }, {
          id: 'second',
          label: 'Second',
        }]}
        selectedAction={selected}
        onSelectAction={id => {
          selections.push(id);
          setSelected(id);
        }}
      >
        <Text>row</Text>
      </EditPage>
    );
  }
  const mount = async (start: string): Promise<(key: string) => Promise<void>> => {
    const input = new TestInput();
    const app = render(<Form start={start} />, {
      stdin: input as unknown as NodeJS.ReadStream,
      stdout: new TestOutput() as unknown as NodeJS.WriteStream,
      patchConsole: false,
    });
    context.after(() => app.unmount());
    await rendered(app);
    return async key => {
      await pressKey(input, key);
      await rendered(app);
    };
  };

  const onField = await mount('field');
  await onField('\x1b[C');
  assert.deepEqual(selections, [], 'a selected field keeps ←/→');

  const press = await mount('save');
  for (const key of ['\x1b[C', '\x1b[C', '\x1b[C', '\x1b[D', '\x1b[D', '\x1b[D']) {
    await press(key);
  }
  // At either end the selection stays where it is.
  assert.deepEqual(selections, ['first', 'second', 'first', 'save']);
});

test('an action line stays one line on a narrow terminal', () => {
  const output = new TestOutput();
  Object.defineProperty(output, 'columns', {
    value: 30,
  });
  const instance = render(
    <ActionLine
      actions={['first', 'second', 'third'].map(id => ({
        id,
        label: `${id} action with a long label`,
      }))}
      selectedId="second"
      onSelect={() => {}}
      inputActive={false}
    />,
    {stdout: output as unknown as NodeJS.WriteStream, patchConsole: false},
  );
  instance.unmount();
  const lines = output.output.split('\n').filter(line => line.trim().length > 0);
  assert.equal(lines.length, 1, output.output);
});

test('measures wrapping shortcuts, surrounding layout, and form actions independently of caller content', async () => {
  const measure = async (element: (report: (height: number, surrounding: number) => void) => React.ReactNode): Promise<readonly [number, number]> => {
    const output = new TestOutput();
    Object.defineProperty(output, 'columns', {
      value: 40,
    });
    let metrics: readonly [number, number] | undefined;
    const instance = render(<Box flexDirection="column">
      <Text>outer-header-marker</Text>
      {element((height, surrounding) => {
        metrics = [height, surrounding];
      })}
      <Text>outer-footer-marker</Text>
    </Box>, {
      stdin: new TestInput() as unknown as NodeJS.ReadStream,
      stdout: output as unknown as NodeJS.WriteStream,
      interactive: true,
      exitOnCtrlC: false,
      patchConsole: false,
    });
    try {
      await rendered(instance);
      assert.ok(metrics, output.output);
      return metrics;
    } finally {
      instance.unmount();
    }
  };
  const base = await measure(report => <Page title="title-marker" onChromeHeight={report}><Text>content-marker</Text></Page>);
  const taller = await measure(report => <Page title="title-marker" onChromeHeight={report}><Text>{'content-marker\n'.repeat(4)}</Text></Page>);
  assert.deepEqual(taller, base);
  assert.equal(base[1], 2);
  const listed = await measure(report => <Page title="title-marker" onChromeHeight={report}>
    <SelectableList count={20} selectedIndex={0} onSelect={() => undefined} active height={3} noun="items" renderItem={index => <Text>{String(index)}</Text>} />
  </Page>);
  assert.ok(listed[0] > base[0]);
  assert.equal(listed[1], base[1]);
  const edit = await measure(report => <EditPage title="title-marker" onChromeHeight={report} saveLabel={'save-marker '.repeat(5)} saveSelected problems={['problem-marker']}>
    <Text>content-marker</Text>
  </EditPage>);
  assert.ok(edit[0] > base[0]);
  assert.equal(edit[1], base[1]);
});
