import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import {
  MAX_CHAT_FOLDER_NAME_LENGTH,
  type AiChat,
  type AiChatFolder,
  type UpdateAiChatInput,
} from '@adnest/shared';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  MoreIcon,
  PlusIcon,
  SidebarIcon,
} from '@/components/icons';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useAiChats,
  useDeleteAiChatFolder,
  useSaveAiChatFolder,
  useSaveAiChatSettings,
  useUpdateAiChat,
} from '@/hooks/queries';
import { errorMessage } from '@/lib/format';
import { cn } from '@/lib/utils';

/** The button that opens a chat's or a folder's menu. */
function MenuButton({ label }: { label: string }) {
  return (
    <DropdownMenuTrigger asChild>
      <Button type="button" variant="ghost" size="icon-xs" className="shrink-0" aria-label={label}>
        <MoreIcon aria-hidden />
      </Button>
    </DropdownMenuTrigger>
  );
}

function ChatRow({
  chat,
  open,
  folders,
  onOpen,
}: {
  chat: AiChat;
  open: boolean;
  folders: AiChatFolder[];
  onOpen: () => void;
}) {
  const update = useUpdateAiChat();
  const navigate = useNavigate();
  const archived = chat.archived_at !== null;

  function change(input: UpdateAiChatInput, done: string) {
    update.mutate(
      { id: chat.id, input },
      {
        onSuccess: () => {
          toast.success(done);
          // An archived chat leaves the list, so the page does not stay on it.
          if (input.archived && open) void navigate({ search: '' });
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <li className={cn('flex items-center rounded-lg pr-1', open ? 'bg-accent' : 'hover:bg-muted')}>
      <Link
        to={{ search: `?chat=${chat.id}` }}
        onClick={onOpen}
        aria-current={open ? 'page' : undefined}
        title={chat.title}
        className="min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-sm"
      >
        {chat.title}
      </Link>
      <DropdownMenu>
        <MenuButton label={`Options for ${chat.title}`} />
        <DropdownMenuContent align="end" className="w-48">
          {folders.length > 0 ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Move to folder</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-72 max-w-60 overflow-y-auto">
                {folders
                  .filter((folder) => folder.id !== chat.folder_id)
                  .map((folder) => (
                    <DropdownMenuItem
                      key={folder.id}
                      onSelect={() => change({ folder_id: folder.id }, `Moved to “${folder.name}”`)}
                    >
                      <span className="truncate">{folder.name}</span>
                    </DropdownMenuItem>
                  ))}
                {chat.folder_id ? (
                  <DropdownMenuItem
                    onSelect={() => change({ folder_id: null }, 'Moved out of the folder')}
                  >
                    No folder
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          <DropdownMenuItem
            onSelect={() =>
              change({ archived: !archived }, archived ? 'Chat restored' : 'Chat archived')
            }
          >
            {archived ? 'Restore' : 'Archive'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** Names a new folder, or renames `folder`. */
function FolderNameDialog({
  folder,
  separate,
  onClose,
}: {
  folder: AiChatFolder | null;
  /** Whether each folder has a memory of its own. */
  separate: boolean;
  onClose: () => void;
}) {
  const save = useSaveAiChatFolder();
  const [name, setName] = useState(folder?.name ?? '');

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate(
      { id: folder?.id, name: name.trim() },
      {
        onSuccess: () => {
          toast.success(folder ? 'Folder renamed' : 'Folder created');
          onClose();
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{folder ? 'Rename folder' : 'New folder'}</DialogTitle>
            <DialogDescription>
              {separate
                ? 'In a folder, AdNest AI remembers only what you say in that folder.'
                : 'Folders keep your chats apart. AdNest AI remembers what you say in all of them.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ai-folder-name">Folder name</Label>
            <Input
              id="ai-folder-name"
              autoFocus
              maxLength={MAX_CHAT_FOLDER_NAME_LENGTH}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || !name.trim()}>
              {save.isPending ? 'Saving…' : folder ? 'Rename' : 'Create folder'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteFolderDialog({ folder, onClose }: { folder: AiChatFolder; onClose: () => void }) {
  const remove = useDeleteAiChatFolder();
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{folder.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            Only the folder is deleted. Its chats are kept and move out of it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="reject"
            disabled={remove.isPending}
            onClick={(event) => {
              event.preventDefault();
              remove.mutate(folder.id, {
                onSuccess: () => {
                  toast.success('Folder deleted');
                  onClose();
                },
                onError: (error) => toast.error(errorMessage(error)),
              });
            }}
          >
            {remove.isPending ? 'Deleting…' : 'Delete folder'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Whether each folder has a memory of its own. Shared by the organization's owners. */
function FolderMemorySetting({ separate }: { separate: boolean }) {
  const save = useSaveAiChatSettings();
  return (
    <label className="flex items-start gap-2 border-t px-2 pt-3 text-sm">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={separate}
        disabled={save.isPending}
        onChange={(event) =>
          save.mutate(
            { separate_folders: event.target.checked },
            {
              onSuccess: (saved) =>
                toast.success(
                  saved.separate_folders
                    ? 'Each folder now has its own memory'
                    : 'All chats and folders now share one memory',
                ),
              onError: (error) => toast.error(errorMessage(error)),
            },
          )
        }
      />
      <span>
        Separate memory for each folder
        <span className="block text-xs text-muted-foreground">
          {separate
            ? 'In a folder, AdNest AI remembers only that folder’s chats.'
            : 'AdNest AI remembers all your chats and folders together.'}
        </span>
      </span>
    </label>
  );
}

/**
 * The organization's chats with AdNest AI: by folder, then those in none, then the archived
 * ones. Which one is open is in the page's address. Owners only (so is the API).
 */
export function AiChatList({
  openId,
  onOpen = () => {},
}: {
  openId: string | null;
  /** Called when a chat is opened or started, e.g. to close the panel this is shown in. */
  onOpen?: () => void;
}) {
  const { data, isPending, error } = useAiChats();
  const navigate = useNavigate();
  const [naming, setNaming] = useState<{ folder: AiChatFolder | null } | null>(null);
  const [deleting, setDeleting] = useState<AiChatFolder | null>(null);
  /** The folders folded up, by id. */
  const [folded, setFolded] = useState<string[]>([]);

  function startIn(folder?: AiChatFolder) {
    void navigate({ search: folder ? `?folder=${folder.id}` : '' });
    onOpen();
  }

  const folders = data?.folders ?? [];
  const active = data?.chats.filter((chat) => chat.archived_at === null) ?? [];
  const archived = data?.chats.filter((chat) => chat.archived_at !== null) ?? [];
  const loose = active.filter((chat) => chat.folder_id === null);
  const rows = (chats: AiChat[]) =>
    chats.map((chat) => (
      <ChatRow
        key={chat.id}
        chat={chat}
        open={chat.id === openId}
        folders={folders}
        onOpen={onOpen}
      />
    ));

  return (
    <nav aria-label="Chats" className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex gap-2">
        <Button type="button" size="sm" className="flex-1" onClick={() => startIn()}>
          <PlusIcon aria-hidden /> New chat
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setNaming({ folder: null })}
        >
          <FolderIcon aria-hidden /> New folder
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
        {isPending ? <p className="px-2 text-sm text-muted-foreground">Loading chats…</p> : null}
        {error ? <p className="px-2 text-sm text-destructive">{errorMessage(error)}</p> : null}

        {folders.map((folder) => {
          const chats = active.filter((chat) => chat.folder_id === folder.id);
          const open = !folded.includes(folder.id);
          return (
            <section key={folder.id} aria-label={folder.name}>
              <div className="flex items-center gap-1.5 pr-1 pl-2">
                <h3 className="min-w-0 flex-1 text-sm font-semibold">
                  <button
                    type="button"
                    aria-expanded={open}
                    title={folder.name}
                    onClick={() =>
                      setFolded((ids) =>
                        open ? [...ids, folder.id] : ids.filter((id) => id !== folder.id),
                      )
                    }
                    className="flex w-full items-center gap-1.5 rounded-md py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {open ? (
                      <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
                    ) : (
                      <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
                    )}
                    <FolderIcon aria-hidden className="size-4 shrink-0" />
                    <span className="truncate">{folder.name}</span>
                  </button>
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`New chat in ${folder.name}`}
                  onClick={() => startIn(folder)}
                >
                  <PlusIcon aria-hidden />
                </Button>
                <DropdownMenu>
                  <MenuButton label={`Options for folder ${folder.name}`} />
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setNaming({ folder })}>
                      Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(folder)}>
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {!open ? null : chats.length > 0 ? (
                <ul className="mt-1 ml-3 border-l pl-1">{rows(chats)}</ul>
              ) : (
                <p className="px-2 py-1 pl-8 text-xs text-muted-foreground">No chats yet</p>
              )}
            </section>
          );
        })}

        {loose.length > 0 ? (
          <section aria-label="Chats in no folder">
            {folders.length > 0 ? (
              <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">Chats</h3>
            ) : null}
            <ul>{rows(loose)}</ul>
          </section>
        ) : null}

        {archived.length > 0 ? (
          <details>
            <summary className="cursor-pointer px-2 py-1 text-xs font-medium text-muted-foreground">
              Archived ({archived.length})
            </summary>
            <ul>{rows(archived)}</ul>
          </details>
        ) : null}
      </div>

      {data && folders.length > 0 ? <FolderMemorySetting separate={data.separate_folders} /> : null}

      {naming ? (
        <FolderNameDialog
          folder={naming.folder}
          separate={data?.separate_folders ?? false}
          onClose={() => setNaming(null)}
        />
      ) : null}
      {deleting ? <DeleteFolderDialog folder={deleting} onClose={() => setDeleting(null)} /> : null}
    </nav>
  );
}

const COLLAPSED_KEY = 'adnest-ai-chats-collapsed';

/** Whether this device keeps the panel collapsed; false when storage is blocked. */
function storedCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * The chats as a column against the navigation rail, which collapses to a strip. Hidden below
 * `lg`, where the page has a button that opens them instead.
 */
export function AiChatPanel() {
  const [params] = useSearchParams();
  const [collapsed, setCollapsed] = useState(storedCollapsed);

  function toggle() {
    setCollapsed(!collapsed);
    try {
      window.localStorage.setItem(COLLAPSED_KEY, String(!collapsed));
    } catch {
      // Storage is blocked: the choice lasts until the page is left.
    }
  }

  return (
    <aside
      aria-label="Chats and folders"
      className={cn(
        'hidden shrink-0 flex-col gap-3 border-r bg-card py-5 lg:flex',
        collapsed ? 'w-14 items-center' : 'w-72 px-3',
      )}
    >
      <div className="flex items-center justify-between">
        {collapsed ? null : <h2 className="px-2 text-sm font-semibold">Chats</h2>}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Show chats and folders' : 'Hide chats and folders'}
          title={collapsed ? 'Show chats and folders' : 'Hide chats and folders'}
          onClick={toggle}
        >
          <SidebarIcon aria-hidden />
        </Button>
      </div>
      {collapsed ? (
        <Button asChild size="icon-sm">
          <Link to={{ search: '' }} aria-label="New chat" title="New chat">
            <PlusIcon aria-hidden />
          </Link>
        </Button>
      ) : (
        <AiChatList openId={params.get('chat')} />
      )}
    </aside>
  );
}
