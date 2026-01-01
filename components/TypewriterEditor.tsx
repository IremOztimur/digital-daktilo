'use client';

import React, { useRef, useState, useCallback } from 'react';
import CodeMirror, { ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { EditorView } from '@codemirror/view';
import { useTypewriterSound, SoundType } from '@/hooks/useTypewriterSound';

export default function TypewriterEditor() {
  const [content, setContent] = useState("# Untitled\n\nStart typing...");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [soundType, setSoundType] = useState<SoundType>('classic');
  const { playClick } = useTypewriterSound(soundEnabled, soundType);
  const editorRef = useRef<ReactCodeMirrorRef>(null);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Play sound on key press, filtering out some system keys
    if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key !== 'Shift' && e.key !== 'CapsLock') {
        playClick();
    }
  };

  const handleChange = useCallback((val: string) => {
    setContent(val);
  }, []);

  const handleExport = () => {
    const blob = new Blob([content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'draft.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(content).then(() => {
        alert('Copied to clipboard!');
    });
  };

  const toggleSound = () => setSoundEnabled(!soundEnabled);

  // Custom theme to style the editor
  const typewriterTheme = EditorView.theme({
    "&": {
      height: "100vh",
      fontSize: "20px",
      backgroundColor: "transparent",
    },
    ".cm-content": {
      fontFamily: "var(--font-courier-prime), monospace",
      maxWidth: "700px",
      margin: "0 auto",
      paddingTop: "45vh", 
      paddingBottom: "45vh",
    },
    ".cm-line": {
      lineHeight: "2",
    },
    ".cm-cursor": {
      borderLeftColor: "black",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-cursor": {
      animation: "steps(1) cm-blink 1.2s infinite",
    },
    ".cm-scroller": {
      overflow: "auto",
      scrollBehavior: "smooth",
    }
  });

  // Extension to force center scrolling on every update that changes selection/doc
  const typewriterScroll = EditorView.updateListener.of((update) => {
    if (update.docChanged || update.selectionSet) {
      if (update.view) {
        const cursor = update.state.selection.main.head;
        requestAnimationFrame(() => {
            update.view.dispatch({
                effects: EditorView.scrollIntoView(cursor, { y: "center" })
            });
        });
      }
    }
  });

  return (
    <div className="relative w-full h-screen bg-transparent" onKeyDown={handleKeyDown}>
      <CodeMirror
        ref={editorRef}
        value={content}
        onChange={handleChange}
        height="100vh"
        theme={typewriterTheme}
        extensions={[
            markdown(), 
            EditorView.lineWrapping, 
            typewriterScroll
        ]}
        basicSetup={{
            lineNumbers: false,
            foldGutter: false,
            highlightActiveLine: false, 
            highlightActiveLineGutter: false,
            dropCursor: false,
            allowMultipleSelections: false,
            indentOnInput: false,
        }}
      />

      {/* Floating Toolbar */}
      <div className="fixed bottom-6 right-6 flex gap-4 opacity-50 hover:opacity-100 transition-opacity items-center">
        <div className="flex gap-2 bg-gray-100 p-1 rounded-full">
            <button 
                onClick={toggleSound} 
                className="p-2 bg-gray-200 rounded-full hover:bg-gray-300 text-sm font-mono w-10 h-10 flex items-center justify-center transition-colors"
                title={soundEnabled ? "Mute" : "Unmute"}
            >
                {soundEnabled ? "🔊" : "🔇"}
            </button>
            
            {soundEnabled && (
                <select
                    value={soundType}
                    onChange={(e) => setSoundType(e.target.value as SoundType)}
                    className="bg-transparent text-sm font-mono outline-none cursor-pointer pr-2"
                    title="Select Sound Type"
                >
                    <option value="classic">Classic</option>
                    <option value="deep">Thock</option>
                    <option value="sharp">Clicky</option>
                </select>
            )}
        </div>

        <button 
            onClick={handleCopy} 
            className="p-2 bg-gray-200 rounded-full hover:bg-gray-300 text-sm font-mono w-10 h-10 flex items-center justify-center transition-colors"
            title="Copy to Clipboard"
        >
            📋
        </button>
        <button 
            onClick={handleExport} 
            className="p-2 bg-gray-200 rounded-full hover:bg-gray-300 text-sm font-mono w-10 h-10 flex items-center justify-center transition-colors"
            title="Download Markdown"
        >
            💾
        </button>
      </div>
    </div>
  );
}

