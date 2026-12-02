/**
 * PersonCommentList - comments one person wrote, grouped by PR (newest
 * PR activity first): each PR as a link with View in table, and under it
 * each comment's file and line (for a thread comment), when, whether its
 * thread is resolved, a link to it on GitHub, and its text. A thread
 * comment's "Show thread" opens the whole thread for context, the
 * person's own comment marked.
 *
 * Used by Review stats' comment cells and the Authors view's Comments.
 *
 * @module components/PersonCommentList
 */

import { useState } from 'react';
import type { PersonComment } from '../helpers/person-comments.helpers.ts';
import type { ReviewThreadComment } from '../types/pr-data.ts';
import { ActorIdentity } from './ActorIdentity';
import { AuthorPrLinkRow, authorPrRowKey } from './AuthorPrLinkRow';
import { usePrData } from '../state/PrDataContext';
import { usePrInsightsDisplay } from '../state/PrInsightsDisplayContext';
import { useMarkdownAttachmentSource } from '../state/MarkdownAttachmentContext';
import { createPrFormattingHelpers } from '../helpers/pr-formatting.helpers.ts';

const { formatIsoDatetime } = createPrFormattingHelpers();

function Markdown({ text }: { text: string }) {
  const { renderMarkdownAsHtml } = usePrInsightsDisplay();
  const attachmentSource = useMarkdownAttachmentSource();
  return (
    <div
      className="person-comment-body pr-markdown"
      dangerouslySetInnerHTML={{ __html: renderMarkdownAsHtml(text || '(no comment text)', attachmentSource) }}
    />
  );
}

function ThreadContext({ comment }: { comment: PersonComment }) {
  const { payload } = usePrData();
  const pr = comment.entry.data || {};
  const own = comment.url;
  const threadComments: ReviewThreadComment[] = comment.thread?.comments || [];
  return (
    <ol className="person-comment-thread" aria-label="Thread">
      {threadComments.map((threadComment, index) => {
        const isOwn = Boolean(own) && threadComment.url === own;
        return (
          <li key={threadComment.id || index} className="person-comment-thread-item" data-own={isOwn ? 'true' : undefined}>
            <p className="person-comment-meta">
              <ActorIdentity row={pr} login={threadComment.authorLogin} actorsMap={payload?.actorsMap} fallbackName={threadComment.authorName} />
              {threadComment.createdAt && <span> · {formatIsoDatetime(threadComment.createdAt)}</span>}
              {isOwn && <span className="person-comment-badge">This comment</span>}
            </p>
            <Markdown text={String(threadComment.body || '')} />
          </li>
        );
      })}
    </ol>
  );
}

function CommentItem({ comment }: { comment: PersonComment }) {
  const [threadOpen, setThreadOpen] = useState(false);
  const threadSize = comment.thread?.comments?.length ?? 0;
  const where = comment.kind === 'thread' ? [comment.path, comment.line ? `line ${comment.line}` : ''].filter(Boolean).join(', ') : 'Top-level comment';
  return (
    <li className="person-comment">
      <p className="person-comment-meta">
        {where && <span className="person-comment-where">{where}</span>}
        {comment.createdAt && <span> · {formatIsoDatetime(comment.createdAt)}</span>}
        {comment.kind === 'thread' && (
          <span className="person-comment-badge" data-tone={comment.resolved ? 'resolved' : 'open'}>
            {comment.resolved ? 'Resolved' : 'Open'}
          </span>
        )}
        {comment.url && (
          <a href={comment.url} target="_blank" rel="noopener noreferrer" className="person-comment-link">
            On GitHub
          </a>
        )}
      </p>
      {threadOpen && threadSize > 0 ? <ThreadContext comment={comment} /> : <Markdown text={comment.body} />}
      {threadSize > 1 && (
        <button type="button" className="ui-link-button person-comment-thread-toggle" aria-expanded={threadOpen} onClick={() => setThreadOpen((open) => !open)}>
          {threadOpen ? 'Show only this comment' : `Show thread (${threadSize} comments)`}
        </button>
      )}
    </li>
  );
}

export function PersonCommentList({ comments, label }: { comments: PersonComment[]; label: string }) {
  // Grouped by PR, keeping the newest-first order of each PR's newest comment.
  const groups: Array<{ key: string; comments: PersonComment[] }> = [];
  const byKey = new Map<string, PersonComment[]>();
  comments.forEach((comment) => {
    const key = authorPrRowKey(comment.entry);
    let list = byKey.get(key);
    if (!list) {
      list = [];
      byKey.set(key, list);
      groups.push({ key, comments: list });
    }
    list.push(comment);
  });
  return (
    <ul className="person-comment-groups" aria-label={label}>
      {groups.map((group) => (
        <li key={group.key} className="person-comment-group">
          <ul className="author-stats-source-list person-comment-pr">
            <AuthorPrLinkRow
              entry={group.comments[0]!.entry}
              detail={`${group.comments.length} ${group.comments.length === 1 ? 'comment' : 'comments'}`}
            />
          </ul>
          <ul className="person-comment-items">
            {group.comments.map((comment) => (
              <CommentItem key={comment.key} comment={comment} />
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
