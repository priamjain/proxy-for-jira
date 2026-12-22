import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import { Home } from './Home';
import { Panel } from './Panel';
import './styles.css';

async function start() {
  await view.theme.enable().catch(() => undefined);
  const context = await view.getContext();
  const root = createRoot(document.getElementById('root')!);
  root.render(context.moduleKey === 'proxy-panel' ? <Panel /> : <Home />);
}

void start();
