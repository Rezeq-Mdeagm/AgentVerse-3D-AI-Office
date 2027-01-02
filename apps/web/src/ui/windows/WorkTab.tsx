import { memo, useMemo } from 'react';
import { effortLabel, formatDuration, formatTokens, formatUsd, type Employee, type Task } from '@agentverse/shared';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { useUi } from '../../state/ui.ts';
import { FileChips } from '../attach.tsx';
import { Button, Empty, Markdown } from '../kit.tsx';
import { Fact, PriorityMark, Section, Steps, TASK_LABEL, TaskActions, TaskState, TaskTime } from '../parts.tsx';

export function WorkTab({ e }: { e: Employee }) {
  const all = useOffice((s) => s.tasks), project = useOffice((s) => (e.projectId ? s.projects[e.projectId] : undefined));
  const may = useCanManage();
  const { open, queue, past } = useMemo(() => {
    const mine = list(all).filter((t) => t.employeeId === e.id);
    return {
      open: mine.filter((t) => t.status === 'running' || t.status === 'review' || t.status === 'blocked').sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? '')),
      queue: mine.filter((t) => t.status === 'queued').sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt)),
      past: mine.filter((t) => t.status === 'done' || t.status === 'failed' || t.status === 'cancelled').sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt)),
    };
  }, [all, e.id]);
  const s = e.stats;
  return (
    <div className="grid gap-6">
      <Section title="Now" right={may && <Button small look="primary" icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'task', employeeId: e.id } })}>Give a task</Button>}>
        {open.length ? open.map((t) => <TaskCard key={t.id} t={t} />) : <p className="text-ink2">No open task. {e.name} can still answer questions and take instructions.</p>}
      </Section>
      {queue.length > 0 && (
        <Section title="Next">
          {queue.map((t) => <TaskCard key={t.id} t={t} />)}
        </Section>
      )}
      <Section title="Numbers since the first day">
        <dl className="grid gap-1.5">
          <Fact label="Tasks">{s.tasksDone} done, {s.tasksFailed} failed</Fact>
          <Fact label="Time at work">{formatDuration(s.busyMs)} in {s.turns} turns</Fact>
          <Fact label="Tools">{s.toolCalls} calls, {s.filesChanged} file changes</Fact>
          <Fact label="Tokens">{formatTokens(s.inputTokens)} in, {formatTokens(s.outputTokens)} out</Fact>
          <Fact label="Estimated cost">{formatUsd(s.costUsd)}{s.costIncomplete ? ', without models whose price is not known' : ''}</Fact>
          <Fact label="Project">{project ? project.name : 'None'}</Fact>
        </dl>
      </Section>
      {past.length > 0 && (
        <Section title="Finished">
          {past.slice(0, 30).map((t) => <TaskCard key={t.id} t={t} />)}
        </Section>
      )}
      {!open.length && !queue.length && !past.length && <Empty title="Nothing here yet">Tasks you give to {e.name} are listed here with their steps and results.</Empty>}
    </div>
  );
}

/** One task. Under a heading that says its state already, the card does not repeat it. */
export const TaskCard = memo(function TaskCard({ t, who, under }: { t: Task; who?: React.ReactNode; under?: string }) {
  const waits = useOffice((s) => t.dependsOn.map((d) => s.tasks[d]).filter((d): d is Task => !!d && d.status !== 'done').map((d) => d.title).join(', '));
  return (
    <article className="grid gap-2 rounded-md border border-rule p-3">
      {/* On a narrow card the state goes below, so that the title has the whole width. */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h4 className="min-w-0 flex-[1_1_10.5rem] break-words text-[16px]">{t.title}</h4>
        {under !== TASK_LABEL[t.status] && <TaskState t={t} />}
      </div>
      <p className="flex flex-wrap items-center gap-x-3 text-[14px] text-ink2">{who}<PriorityMark p={t.priority} /><TaskTime t={t} />{t.steps.length > 0 && <span>{t.steps.filter((s) => s.status === 'done').length} of {t.steps.length} steps</span>}{t.effort && <span>{effortLabel(t.effort)} effort</span>}{t.attachments.length > 0 && <span>{t.attachments.length} {t.attachments.length === 1 ? 'file' : 'files'}</span>}{t.costUsd > 0 && <span>{formatUsd(t.costUsd)}</span>}</p>
      <Steps t={t} slim />
      {(t.blocker || t.error) && <p className="break-words text-[14.5px] text-stamp">{t.blocker ?? t.error}</p>}
      {waits && t.status === 'queued' && <p className="text-[14px] text-ink2">Waits for: {waits}</p>}
      {(t.details || t.result || t.attachments.length > 0) && (
        <details className="text-[14.5px]">
          <summary className="cursor-pointer text-ink2 hover:text-ink">{t.result ? 'Result' : 'Details'}</summary>
          <div className="mt-2 grid gap-3">
            {t.result && <Markdown text={t.result} />}
            {t.details && <div className="rounded bg-well p-2.5"><p className="mb-1 text-[13.5px] text-ink2">What was asked</p><p className="whitespace-pre-wrap break-words">{t.details}</p></div>}
            <FileChips files={t.attachments} />
          </div>
        </details>
      )}
      <TaskActions t={t} />
    </article>
  );
});
