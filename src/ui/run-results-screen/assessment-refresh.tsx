import React, {useEffect, useState} from 'react';
import {Alert} from '@inkjs/ui';
import {Text, useInput} from 'ink';
import {Page} from '../components/page.js';
import {sanitizeTerminalText} from '../sanitize.js';
import {join} from 'node:path';
import {checkAssessmentRefreshDryRun, prepareAssessmentRefresh, assessmentRefreshRules, readAssessmentRefreshCpus} from '../../workflows/annotation-transfer/assessment-refresh.js';
import {executeSnakemakeRun, type SnakemakeRun} from '../../workflows/execution.js';
import type {WorkflowManifest} from '../../workflows/manifest.js';
import {WorkflowExecutionScreen, type WorkflowRunExecutor} from '../new-run-screen/workflow-execution.js';

export type AssessmentRefresh = {
  prepareRun?: typeof prepareAssessmentRefresh;
  executeRun?: WorkflowRunExecutor<SnakemakeRun>;
  checkDryRun?: typeof checkAssessmentRefreshDryRun;
  readCpus?: typeof readAssessmentRefreshCpus;
};

/** The existing execution screen owns confirmation, preview, logs, cancellation, and cleanup. */
export function AssessmentRefreshScreen({runDirectory, manifest, operations, onBack, inputActive}: {
  runDirectory: string;
  manifest: WorkflowManifest;
  operations?: AssessmentRefresh;
  onBack: () => void;
  inputActive: boolean;
}): React.JSX.Element {
  const [configuration, setConfiguration] = useState<number | string>();
  useEffect(() => {
    let active = true;
    (operations?.readCpus ?? readAssessmentRefreshCpus)(runDirectory).then(value => {
      if (active) {
        setConfiguration(value);
      }
    }, error => {
      if (active) {
        setConfiguration(error instanceof Error ? error.message : String(error));
      }
    });
    return () => {
      active = false;
    };
  }, [runDirectory, operations?.readCpus]);
  useInput((_input, key) => {
    if (key.escape) {
      onBack();
    }
  }, {
    isActive: inputActive && typeof configuration !== 'number',
  });
  if (typeof configuration !== 'number') {
    return <Page title="Refresh annotation assessment" back="Back to results">
      {configuration === undefined ? <Text>Reading saved configuration…</Text> :
        <Alert variant="error">{sanitizeTerminalText(configuration)}</Alert>}
    </Page>;
  }
  const prepare = operations?.prepareRun ?? prepareAssessmentRefresh;
  const allowed = new Set<string>(assessmentRefreshRules);
  return (
    <WorkflowExecutionScreen
      configurationPath={join(runDirectory, 'config.yaml')}
      prepareRun={mode => prepare({
        runDirectory,
        mode,
        cores: configuration,
      })}
      executeRun={operations?.executeRun ?? executeSnakemakeRun}
      dryRunGate={operations?.checkDryRun ?? checkAssessmentRefreshDryRun}
      stages={manifest.stages.filter(stage => stage.rules?.some(rule => allowed.has(rule)))}
      onBack={onBack}
      inputActive={inputActive}
      labels={{
        title: 'Refresh annotation assessment',
        intro: 'Only assessment, provenance, and citation may refresh. Existing transfer and sequence evidence are reused without running LiftOn or extraction.',
        back: 'Back to results',
      }}
    />
  );
}
