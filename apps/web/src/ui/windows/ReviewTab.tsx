import { memo, useMemo } from 'react';
import type { Artifact, Employee } from '@agentverse/shared';
import { list, useOffice } from '../../state/office.ts';
import { openArtifact } from '../../state/ui.ts';
import { Icon } from '../icons.tsx';
import { Ago, Empty, cx } from '../kit.tsx';
import { PersonLink, Section } from '../parts.tsx';
import { ApprovalCard } from './ApprovalCard.tsx';
import { KIND_ICON, REVIEW_LABEL, artifactsOf } from './Monitors.tsx';
import { TaskCard } from './WorkTab.tsx';

/** Handed in on purpose, and nobody looked at it yet. */
export const needsReview = (a: Artifact): boolean => a.submitted && a.reviewStatus === 'unreviewed';

export function ReviewTab({ e }: { e: Employee }) {
  const approvals = useOffice((s) => s.approvals), arts = useOffice((s) => s.artifacts), tasks = useOffice((s) => s.tasks);
  const open = useMemo(() => list(approvals).filter((a) => a.employeeId === e.id && a.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [approvals, e.id]);
  const mine = useMemo(() => artifactsOf(arts, e.id), [arts, e.id]);
  const ready = useMemo(() => list(tasks).filter((t) => t.employeeId === e.id && t.status === 'review'), [tasks, e.id]);
  const fresh = mine.filter(needsReview), rest = mine.filter((a) => !needsReview(a));
  if (!open.length && !mine.length && !ready.length) return <Empty title="Nothing to review">Requests for permission and finished files from {e.name} appear here.</Empty>;
  return (
    <div className="grid gap-6">
      {open.length > 0 && <Section title={`${e.name} is waiting for you`}>{open.map((a) => <ApprovalCard key={a.id} a={a} />)}</Section>}
      {ready.length > 0 && <Section title="Finished tasks to approve">{ready.map((t) => <TaskCard key={t.id} t={t} />)}</Section>}
      {fresh.length > 0 && <Section title="Handed in, not reviewed">{fresh.map((a) => <ArtifactLine key={a.id} a={a} />)}</Section>}
      {rest.length > 0 && <Section title="All files"><div className="grid gap-1">{rest.map((a) => <ArtifactLine key={a.id} a={a} />)}</div></Section>}
    </div>
  );
}

export const ArtifactLine = memo(function ArtifactLine({ a, who }: { a: Artifact; who?: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-well">
      <Icon name={KIND_ICON[a.kind]} className="shrink-0 text-ink2" />
      <button type="button" onClick={() => openArtifact(a.id)} className="min-w-0 flex-1 text-left">
        <span className="block truncate font-head font-medium">{a.title}</span>
        <span className="block truncate text-[13.5px] text-ink2" title={a.path}>{a.summary || a.path}</span>
      </button>
      {who && <span className="shrink-0 text-[14px]"><PersonLink id={a.employeeId} /></span>}
      <span className="shrink-0 text-right text-[13.5px]">
        <span className={cx('block', a.reviewStatus === 'approved' ? 'text-marker' : a.reviewStatus === 'unreviewed' ? 'text-ink2' : 'text-stamp')}>{REVIEW_LABEL[a.reviewStatus]}</span>
        <span className="block text-ink3"><Ago at={a.updatedAt} /></span>
      </span>
    </div>
  );
});
