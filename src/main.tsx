import { createRoot } from "react-dom/client";
  import App from "./app/App.tsx";
  import "./styles/index.css";
  import "./i18n";

  // After an update, an open tab may ask for a page file that no longer exists: reload once to get the new version.
  window.addEventListener('vite:preloadError', (event) => {
    const last = Number(sessionStorage.getItem('shopno_reloaded_at') || 0);
    if (Date.now() - last < 10000) return;
    sessionStorage.setItem('shopno_reloaded_at', String(Date.now()));
    event.preventDefault();
    window.location.reload();
  });

  createRoot(document.getElementById("root")!).render(<App />);