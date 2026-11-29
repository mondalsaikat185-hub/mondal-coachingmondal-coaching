// src/lib/library-split.ts
// Pure logic module for Library: Notes vs Exams split (R20).
// NO React, NO fetch.

export type ItemSide = 'exam' | 'note' | 'folder';

export interface LibrarySplitItem {
  id: string;
  title?: string;
  type?: string;
  isFolder?: boolean | string;
  parentId?: string | null;
  [key: string]: any;
}

export interface BatchItem {
  id: string;
  name?: string;
  assignedItemsMap?: Record<string, any> | string;
  scheduledStartTimeMap?: Record<string, any> | string;
  [key: string]: any;
}

/**
 * Normalizes legacy folder relations so GK items are cleanly structured under
 * the unified GK root (l8MW3d6ALGF1fs5OxUxt).
 */
export function normalizeLibraryItems(items: LibrarySplitItem[]): LibrarySplitItem[] {
  return items
    .filter(item => {
      // Exclude empty duplicate shell
      if (item.id === 'JY3TFimcTMlmVBu4S9go') return false;
      return true;
    })
    .map(item => {
      // 1. Move Static GK (oxxoX1rAin4llTJxOg9h) under Main GK root and ensure clean title
      if (item.id === 'oxxoX1rAin4llTJxOg9h') {
        return {
          ...item,
          parentId: 'l8MW3d6ALGF1fs5OxUxt',
          title: 'Static GK'
        };
      }
      // 2. Move Banking CA and SSC CA directly under Current Affairs in Main GK
      if (item.id === 'jK7FbbtWnMJZQEBFNaag' || item.id === 'id_seaoayahq_mppqi3pf') {
        return {
          ...item,
          parentId: 'YC9c6WbCQWDfmzpNG3XZ'
        };
      }
      // 3. Fallback: If anything has parentId pointing to old GK shell, point to Main GK root
      if (item.parentId === 'hjnyiV4Lw3aEhJagLTpa') {
        return {
          ...item,
          parentId: 'l8MW3d6ALGF1fs5OxUxt'
        };
      }
      return item;
    });
}

/**
 * Rule 1: A FILE's side is decided by its own `type`, never by its folder:
 * - `type === "exam"` -> Exams side
 * - `type === "note"` or `"pdf"` -> Notes side
 * - folders return 'folder'
 */
export function sideOf(item: LibrarySplitItem | null | undefined): ItemSide {
  if (!item) return 'note';
  const isFolder = item.type === 'folder' || item.isFolder === true || String(item.isFolder).toLowerCase() === 'true';
  if (isFolder) return 'folder';
  if (item.type === 'exam') return 'exam';
  return 'note';
}

/**
 * Rule 3 & 5: Student & Admin visibility.
 * - If studentBatchIds is null (admin) -> sees ALL item IDs.
 * - If studentBatchIds is string/array -> sees an item if the item itself OR any folder above it
 *   is in assignedItemsMap of any of the student's batches. Ancestor folders are also added
 *   so the student can navigate down the folder tree.
 */
export function visibleIds(
  rawItems: LibrarySplitItem[],
  batches: BatchItem[],
  studentBatchIds: string[] | string | null
): Set<string> {
  const items = normalizeLibraryItems(rawItems);
  const allIds = new Set(items.map(i => i.id));
  if (studentBatchIds === null) {
    return allIds;
  }

  const batchIdList: string[] = Array.isArray(studentBatchIds)
    ? studentBatchIds.map(s => String(s).trim()).filter(Boolean)
    : typeof studentBatchIds === 'string'
    ? studentBatchIds.split(',').map(s => s.trim()).filter(Boolean)
    : [];

  if (batchIdList.length === 0) {
    return new Set<string>();
  }

  const myBatches = batches.filter(b => batchIdList.includes(b.id));

  // Collect assigned item IDs from batch maps
  const assignedIds = new Set<string>();
  for (const b of myBatches) {
    let map = b.assignedItemsMap;
    if (typeof map === 'string') {
      try { map = JSON.parse(map || '{}'); } catch (e) { map = {}; }
    }
    if (map && typeof map === 'object') {
      for (const id of Object.keys(map)) {
        if (allIds.has(id)) {
          assignedIds.add(id);
        }
      }
    }
  }

  // Pre-build child map for O(N) traversal
  const childrenMap = new Map<string, string[]>();
  const parentMap = new Map<string, string>();
  for (const item of items) {
    if (item.parentId) {
      parentMap.set(item.id, item.parentId);
      const kids = childrenMap.get(item.parentId) || [];
      kids.push(item.id);
      childrenMap.set(item.parentId, kids);
    }
  }

  const visible = new Set<string>();

  // Add assigned items and all their descendants below them
  const queue = Array.from(assignedIds);
  for (const id of queue) {
    visible.add(id);
  }

  while (queue.length > 0) {
    const currId = queue.pop()!;
    const kids = childrenMap.get(currId);
    if (kids) {
      for (const kidId of kids) {
        if (!visible.has(kidId)) {
          visible.add(kidId);
          queue.push(kidId);
        }
      }
    }
  }

  // Add ancestors of all visible items so navigation/breadcrumbs work
  const visibleArray = Array.from(visible);
  for (const id of visibleArray) {
    let pId = parentMap.get(id);
    let depth = 0;
    while (pId && !visible.has(pId) && depth < 30) {
      visible.add(pId);
      pId = parentMap.get(pId);
      depth++;
    }
  }

  return visible;
}

/**
 * Rules 1 & 2: Build the items for a specific side ('exam' or 'note').
 * 1. A file belongs to the side if sideOf(file) === side.
 * 2. A folder appears on a side if it contains (at any depth) at least one visible file of that side,
 *    or if it is a new empty folder created on that side (folderMode).
 */
export function buildSide(
  rawItems: LibrarySplitItem[],
  visible: Set<string>,
  side: 'exam' | 'note'
): { folders: LibrarySplitItem[]; files: LibrarySplitItem[] } {
  const items = normalizeLibraryItems(rawItems);
  const itemMap = new Map<string, LibrarySplitItem>();
  for (const item of items) {
    itemMap.set(item.id, item);
  }

  // 1. Visible files on this side
  const files: LibrarySplitItem[] = [];
  for (const item of items) {
    if (visible.has(item.id) && sideOf(item) === side) {
      files.push(item);
    }
  }

  // 2. Folders containing at least one visible file of this side at any depth
  const folderIdsWithSideFiles = new Set<string>();
  for (const file of files) {
    let pId = file.parentId;
    let depth = 0;
    while (pId && depth < 30) {
      if (folderIdsWithSideFiles.has(pId)) {
        // Ancestors already added
        break;
      }
      const parent = itemMap.get(pId);
      if (!parent) break;
      if (sideOf(parent) === 'folder') {
        folderIdsWithSideFiles.add(parent.id);
      }
      pId = parent.parentId;
      depth++;
    }
  }

  // 3. A folder the admin just created is empty, so rule 2 would hide it and nothing could be put
  //    into it. Show an EMPTY folder only if it was created on this side (folderMode NOTE/EXAM).
  //    Old empty folders without folderMode stay hidden (they were never shown before).
  //    Its parent chain is added only through folders that are already shown on this side or are
  //    themselves such new folders — never pulls in a folder of the other side.
  const foldersWithAnyFile = new Set<string>();
  for (const item of items) {
    if (sideOf(item) === 'folder') continue;
    let pId = item.parentId; let depth = 0;
    while (pId && depth < 30 && !foldersWithAnyFile.has(pId)) {
      foldersWithAnyFile.add(pId);
      pId = itemMap.get(pId)?.parentId; depth++;
    }
  }
  const wantMode = side === 'note' ? 'NOTE' : 'EXAM';
  const isNewEmpty = (f?: LibrarySplitItem) => !!f && sideOf(f) === 'folder' && visible.has(f.id)
    && !foldersWithAnyFile.has(f.id) && String(f.folderMode || '').toUpperCase() === wantMode;
  for (const f of items) {
    if (!isNewEmpty(f)) continue;
    const chain: string[] = []; let cur: LibrarySplitItem | undefined = f; let ok = false; let depth = 0;
    while (cur && depth < 30) {
      if (folderIdsWithSideFiles.has(cur.id)) { ok = true; break; }
      if (!isNewEmpty(cur)) break;
      chain.push(cur.id);
      if (!cur.parentId) { ok = true; break; }
      cur = itemMap.get(cur.parentId); depth++;
    }
    if (ok) chain.forEach(id => folderIdsWithSideFiles.add(id));
  }

  // Identify root "STUDENT'S EXAM" folder if present
  const isStudentsExamRoot = (f: LibrarySplitItem) => {
    if (sideOf(f) !== 'folder') return false;
    if (f.parentId && f.parentId !== '') return false;
    const t = (f.title || '').trim().toUpperCase();
    return f.id === 'SR7Ee9hMJHL2VDqXCnE9' || t === "STUDENT'S EXAM" || t === 'STUDENT EXAM' || t.includes("STUDENT'S EXAM");
  };

  const studentsExamRoot = items.find(isStudentsExamRoot);

  const EXAM_LABEL_MAP: Record<string, string> = {
    'English': 'English Exam',
    'Math': 'Advance Math Exam',
    'Reasoning': 'Reasoning Exam',
    'GK': 'GK Exam'
  };

  const folders: LibrarySplitItem[] = [];
  for (const id of folderIdsWithSideFiles) {
    const folder = itemMap.get(id);
    if (!folder || !visible.has(folder.id)) continue;

    // Flatten root "STUDENT'S EXAM"
    if (studentsExamRoot && folder.id === studentsExamRoot.id) {
      // Exclude root "STUDENT'S EXAM" on both notes and exams side
      continue;
    }

    // Skip old GK folder and its empty shells
    if (folder.id === 'hjnyiV4Lw3aEhJagLTpa' || folder.id === 'lCTV6o2anhvnjYmHmozo') {
      continue;
    }

    // Main GK Root Folder (l8MW3d6ALGF1fs5OxUxt)
    if (folder.id === 'l8MW3d6ALGF1fs5OxUxt') {
      folders.push({
        ...folder,
        parentId: null,
        title: side === 'note' ? 'GK Notes' : 'GK Exam'
      });
      continue;
    }

    if (studentsExamRoot && folder.parentId === studentsExamRoot.id) {
      if (side === 'note') {
        folders.push({
          ...folder,
          parentId: null,
          title: (folder.title?.includes('Notes') ? folder.title : `${folder.title} Notes`)
        });
      } else {
        const newTitle = EXAM_LABEL_MAP[folder.title || ''] || (folder.title?.includes('Exam') ? folder.title : `${folder.title} Exam`);
        folders.push({
          ...folder,
          parentId: null,
          title: newTitle
        });
      }
      continue;
    }

    if (side === 'exam' && (folder.title === "Math's Sheet" || folder.id === 'c9SYtn8GIBtPWwzl1hCO')) {
      folders.push({
        ...folder,
        title: 'Math Exam',
      });
      continue;
    }

    if (side === 'exam' && folder.title === 'Gram Panchayat Notes') {
      folders.push({
        ...folder,
        title: 'Gram Panchayat Exam',
      });
      continue;
    }

    folders.push(folder);
  }

  return { folders, files };
}

/** R110: a set whose title carries "— Verified (N Qs)" is the teacher's checked test set. */
export function isVerifiedTitle(title?: string | null): boolean {
  return /—\s*Verified\s*\(/i.test(String(title || ''));
}

/** R110: comparator part — Verified sets come first; returns 0 when both or neither are Verified. */
export function verifiedFirst(a: { title?: string | null }, b: { title?: string | null }): number {
  return (isVerifiedTitle(b?.title) ? 1 : 0) - (isVerifiedTitle(a?.title) ? 1 : 0);
}
