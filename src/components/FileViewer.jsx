import { useEffect, useState } from 'react';
import { isPdf, docxToHtml } from '../lib/readFile.js';

export default function FileViewer({ file, rawText = '' }) {
  const [url, setUrl] = useState(null);
  const [html, setHtml] = useState('');
  useEffect(() => {
    if (!file) return;
    if (isPdf(file)) {
      const u = URL.createObjectURL(file);
      setUrl(u);
      return () => URL.revokeObjectURL(u);
    }
    setUrl(null);
    docxToHtml(file).then(setHtml).catch(() => setHtml('<p>Hujjatni ko\'rsatib bo\'lmadi</p>'));
  }, [file]);
  if (!file) {
    if (rawText) {
      return (
        <pre className="raw" style={{ maxHeight: 'none', height: '100%', margin: 0, borderRadius: 0 }}>
          {rawText}
        </pre>
      );
    }
    return <div className="empty">Fayl matni saqlanmagan</div>;
  }
  return url ? (
    <iframe className="viewer" src={url} title={file.name} />
  ) : (
    <div className="viewer docx" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
