import { contextBridge, ipcRenderer } from 'electron';

/** The local pages of the program (first-run form, "could not start", restore) talk to the main process through this. */
contextBridge.exposeInMainWorld('till', {
  firstRun: (form: unknown): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('firstrun:submit', form) as Promise<{ ok: boolean; error?: string }>,
  retry: (): void => ipcRenderer.send('retry'),
  restorePage: (): void => ipcRenderer.send('restore:open'),
  restoreCancel: (): void => ipcRenderer.send('restore:cancel'),
  restorePick: (): Promise<string | null> =>
    ipcRenderer.invoke('restore:pick') as Promise<string | null>,
  restore: (input: unknown): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('restore:run', input) as Promise<{ ok: boolean; error?: string }>,
});
