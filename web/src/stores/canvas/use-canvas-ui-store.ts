import { create } from "zustand";

type CanvasUiStore = {
    editingProjectId: string | null;
    editingProjectTitle: string;
    selectedProjectIds: string[];
    selectedFolderIds: string[];
    toggleSelectedFolderId: (id: string, selected: boolean) => void;
    selectLibraryItems: (projectIds: string[], folderIds: string[]) => void;
    deleteProjectIds: string[];
    startEditingProject: (id: string, title: string) => void;
    setEditingProjectTitle: (title: string) => void;
    stopEditingProject: () => void;
    toggleSelectedProjectId: (id: string, selected: boolean) => void;
    setDeleteProjectIds: (ids: string[]) => void;
    removeSelectedProjectIds: (ids: string[]) => void;
    clearSelectedProjectIds: () => void;
};

export const useCanvasUiStore = create<CanvasUiStore>((set) => ({
    editingProjectId: null,
    editingProjectTitle: "",
    selectedProjectIds: [],
    selectedFolderIds: [],
    toggleSelectedFolderId: (id, selected) => set((state) => ({ selectedFolderIds: selected ? [...new Set([...state.selectedFolderIds, id])] : state.selectedFolderIds.filter((item) => item !== id) })),
    selectLibraryItems: (selectedProjectIds, selectedFolderIds) => set({ selectedProjectIds, selectedFolderIds }),
    deleteProjectIds: [],
    startEditingProject: (editingProjectId, editingProjectTitle) => set({ editingProjectId, editingProjectTitle }),
    setEditingProjectTitle: (editingProjectTitle) => set({ editingProjectTitle }),
    stopEditingProject: () => set({ editingProjectId: null }),
    toggleSelectedProjectId: (id, selected) => set((state) => ({ selectedProjectIds: selected ? [...new Set([...state.selectedProjectIds, id])] : state.selectedProjectIds.filter((item) => item !== id) })),
    setDeleteProjectIds: (deleteProjectIds) => set({ deleteProjectIds }),
    removeSelectedProjectIds: (ids) => set((state) => ({ selectedProjectIds: state.selectedProjectIds.filter((id) => !ids.includes(id)) })),
    clearSelectedProjectIds: () => set({ selectedProjectIds: [], selectedFolderIds: [] }),
}));
