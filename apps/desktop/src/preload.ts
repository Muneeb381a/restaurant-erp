import { contextBridge, ipcRenderer } from 'electron';

/** The two local pages of the program (first-run form, "could not start") talk to the main process through this. */
contextBridge.exposeInMainWorld('till', {
  firstRun: (form: unknown): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('firstrun:submit', form) as Promise<{ ok: boolean; error?: string }>,
  retry: (): void => ipcRenderer.send('retry'),
});
