import { contextBridge, ipcRenderer } from 'electron';

/** The two local pages of the program (first-run address, "no internet") talk to the main process through this. */
contextBridge.exposeInMainWorld('till', {
  saveAddress: (address: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('address:save', address) as Promise<{ ok: boolean }>,
  currentAddress: (): Promise<string> => ipcRenderer.invoke('address:get') as Promise<string>,
  retry: (): void => ipcRenderer.send('retry'),
});
