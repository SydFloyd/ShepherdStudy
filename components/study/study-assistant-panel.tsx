type Props = {
  answer: string;
  isStreaming?: boolean;
  onStop?: () => void;
};

export function StudyAssistantPanel({ answer, isStreaming, onStop }: Props) {
  return (
    <article className="card assistantPanel">
      <div className="studyAssistantHeader">
        <h2>Assistant</h2>
        {isStreaming ? (
          <button type="button" className="secondary studyStopButton" onClick={onStop}>Stop</button>
        ) : null}
      </div>
      {isStreaming ? (
        <p className="loadingRow muted studyStreamingStatus" role="status">
          {answer ? "Writing response…" : (
            <><span className="loadingSpinner" aria-hidden="true" />Thinking and checking Scripture…</>
          )}
        </p>
      ) : null}
      {answer ? (
        <p className="studyAssistantText">
          {answer}{isStreaming ? <span className="studyStreamingCursor" aria-hidden="true" /> : null}
        </p>
      ) : null}
    </article>
  );
}
