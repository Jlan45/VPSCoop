import { Command } from 'cmdk';
import { Dialog as DialogPrimitive } from 'radix-ui';
import {
  Bell, Bot, CloudUpload, Download, FolderOpen, KeyRound, Lock, Monitor, Plus, Receipt, Search, Server, Settings,
  SquareTerminal, Sun,
} from 'lucide-react';
import { overlayCls } from '@/components/ui/dialog';
import { Kbd, StatusDot, hostStatus, modKey } from '@/components/ops';
import { useApp } from './context';

const item =
  'flex h-9 cursor-default items-center gap-2.5 rounded-md px-2.5 text-[13px] text-fg-secondary outline-none data-[disabled=true]:opacity-40 data-[selected=true]:bg-active data-[selected=true]:text-fg [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-fg-subtle';
const group =
  '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-fg-subtle';

/** ⌘K: connect to any host by typing its name, or run any global action. */
export function CommandPalette() {
  const app = useApp();
  const { hosts, metrics } = app;
  const run = (fn: () => void) => {
    app.setPaletteOpen(false);
    fn();
  };

  return (
    <DialogPrimitive.Root open={app.paletteOpen} onOpenChange={app.setPaletteOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={overlayCls} />
        <DialogPrimitive.Content className="fixed top-[14vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-elevated text-fg shadow-2xl outline-none">
          <DialogPrimitive.Title className="sr-only">命令面板</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">搜索主机或命令</DialogPrimitive.Description>
          <Command loop>
            <div className="flex items-center gap-2 border-b border-border px-4">
              <Search className="size-4 text-fg-subtle" />
              <Command.Input
                autoFocus
                placeholder="输入主机名连接，或搜索命令…"
                className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-subtle"
              />
              <Kbd>esc</Kbd>
            </div>
            <Command.List className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
              <Command.Empty className="py-10 text-center text-xs text-fg-muted">没有匹配项</Command.Empty>

              {hosts.length > 0 && (
                <Command.Group heading="连接终端" className={group}>
                  {hosts.map((h) => (
                    <Command.Item
                      key={h.id}
                      value={`ssh ${h.name} ${h.host} ${h.groupName} ${h.provider} ${h.tags.join(' ')}`}
                      onSelect={() => run(() => app.openSsh(h))}
                      className={item}
                    >
                      <SquareTerminal />
                      <span className="truncate text-fg">{h.name}</span>
                      <span className="truncate font-mono text-[11px] text-fg-subtle">{h.host}</span>
                      <span className="ml-auto flex shrink-0 items-center gap-2 text-[11px] text-fg-subtle">
                        <StatusDot status={hostStatus(metrics[h.id])} className="size-1.5" />
                        {h.groupName}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              <Command.Group heading="操作" className={group}>
                <Command.Item onSelect={() => run(() => app.openHostEditor(null))} className={item}><Plus /> 添加主机</Command.Item>
                <Command.Item onSelect={() => run(() => app.setImportOpen(true))} className={item}><Download /> 导入主机</Command.Item>
                <Command.Item onSelect={() => run(() => app.setBigScreen(true))} className={item}><Monitor /> 大屏模式</Command.Item>
                <Command.Item onSelect={() => run(() => app.setBackupOpen(true))} className={item}><CloudUpload /> 备份与同步</Command.Item>
                <Command.Item onSelect={() => run(() => app.setAssistantOpen(true))} className={item}>
                  <Bot /> 打开助手<span className="ml-auto"><Kbd>{modKey('J')}</Kbd></span>
                </Command.Item>
                <Command.Item onSelect={() => run(() => app.setTheme(app.theme === 'dark' ? 'light' : 'dark'))} className={item}>
                  <Sun /> 切换{app.theme === 'dark' ? '浅色' : '深色'}主题
                </Command.Item>
                <Command.Item onSelect={() => run(() => void app.lock())} className={item}><Lock /> 锁定</Command.Item>
              </Command.Group>

              {hosts.length > 0 && (
                <Command.Group heading="主机详情" className={group}>
                  {hosts.map((h) => (
                    <Command.Item key={h.id} value={`detail 详情 ${h.name} ${h.host}`} onSelect={() => run(() => app.openHost(h.id))} className={item}>
                      <Server /> {h.name}
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {hosts.length > 0 && (
                <Command.Group heading="文件" className={group}>
                  {hosts.map((h) => (
                    <Command.Item key={h.id} value={`files sftp scp 文件 ${h.name} ${h.host}`} onSelect={() => run(() => app.openScp(h))} className={item}>
                      <FolderOpen /> 浏览 {h.name} 的文件
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              <Command.Group heading="跳转" className={group}>
                <Command.Item onSelect={() => run(() => app.go('fleet', { group: null }))} className={item}><Server /> 主机</Command.Item>
                <Command.Item onSelect={() => run(() => app.go('alerts'))} className={item}><Bell /> 告警</Command.Item>
                <Command.Item onSelect={() => run(() => app.go('billing'))} className={item}><Receipt /> 账单</Command.Item>
                <Command.Item onSelect={() => run(() => app.go('keys'))} className={item}><KeyRound /> 密钥</Command.Item>
                <Command.Item onSelect={() => run(() => app.go('settings'))} className={item}><Settings /> 设置</Command.Item>
              </Command.Group>
            </Command.List>
            <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-[11px] text-fg-subtle">
              <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> 选择</span>
              <span><Kbd>↵</Kbd> 执行</span>
            </div>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
