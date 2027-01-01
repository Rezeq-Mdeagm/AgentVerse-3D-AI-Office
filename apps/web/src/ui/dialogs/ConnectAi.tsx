import { useUi } from '../../state/ui.ts';
import { AiBoard } from '../ais.tsx';
import { Modal } from './Modal.tsx';

/** Claude, ChatGPT, Gemini and the others: which are connected, and how to connect one more. */
export function ConnectAi({ family }: { family: string | null }) {
  return (
    <Modal wide title="Your AIs" onClose={() => useUi.setState({ ais: null })}>
      <div className="min-h-0 overflow-y-auto bg-paper px-5 py-4" key={family ?? 'all'}><AiBoard family={family} onFamily={(f) => useUi.setState({ ais: { family: f } })} /></div>
    </Modal>
  );
}
