/** An error message with a "Try again" button, used by the side panels. */
export default function RetryMessage({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="py-16 text-center text-sm text-white/60">
      <p>{message}</p>
      <button type="button" onClick={onRetry} className="mt-3 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white font-semibold">
        Try again
      </button>
    </div>
  );
}
