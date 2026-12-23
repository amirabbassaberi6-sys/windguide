import { DiagnosticLogEntry } from '../../shared/types';

type LogListener = (entry: DiagnosticLogEntry) => void;

const MAX_LOG_ENTRIES = 350;

export class DiagnosticsService {
  private entries: DiagnosticLogEntry[] = [];
  private listeners: Set<LogListener> = new Set();
  private seq = 0;

  public log(input: Omit<DiagnosticLogEntry, 'id' | 'timestamp'>): DiagnosticLogEntry {
    const entry: DiagnosticLogEntry = {
      id: `${Date.now()}-${++this.seq}`,
      timestamp: new Date().toISOString(),
      ...input,
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_LOG_ENTRIES) {
      this.entries = this.entries.slice(this.entries.length - MAX_LOG_ENTRIES);
    }
    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // ignore listener errors
      }
    }
    return entry;
  }

  public getAll(): DiagnosticLogEntry[] {
    return [...this.entries];
  }

  public clear(): void {
    this.entries = [];
  }

  public subscribe(listener: LogListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
