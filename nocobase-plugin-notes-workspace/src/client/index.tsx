import React, { useEffect } from 'react';
import { Plugin, useAPIClient, useCurrentUserContext } from '@nocobase/client';
import { AdminNotes } from '../../../nocobase-workspace/src/admin';
import { api, type SessionUser } from '../../../nocobase-workspace/src/api';
import adminStyles from '../../../nocobase-workspace/src/admin.css?inline';

function resolveCurrentUser(context: any): SessionUser | undefined {
  const value = context?.data?.data ?? context?.data ?? context?.user ?? context;
  return value && (value.id !== undefined || value.username) ? value : undefined;
}

function NativeNotesAdmin() {
  const nativeApi = useAPIClient();
  const currentUser = useCurrentUserContext();
  const user = resolveCurrentUser(currentUser);

  useEffect(() => {
    api.setToken(nativeApi.auth.token || '');
  }, [nativeApi]);

  if (!user) {
    return <div style={{ padding: 24 }}>正在加载管理员信息…</div>;
  }

  return (
    <div className="notes-workspace-native-admin">
      <style>{adminStyles}</style>
      <header className="notes-workspace-native-heading">
        <div>
          <h1>笔记管理</h1>
          <p>统一管理笔记、标签、附件、关联关系和写作流程。</p>
        </div>
        <a href="/workspace/">进入知识库</a>
      </header>
      <AdminNotes user={user} embedded onLogout={() => nativeApi.auth.signOut()} />
    </div>
  );
}

class NotesWorkspaceClientPlugin extends Plugin {
  async load() {
    this.app.pluginSettingsManager.add('notes-workspace', {
      title: '笔记管理',
      icon: 'FileTextOutlined',
      Component: NativeNotesAdmin,
      sort: -80,
    });
  }
}

export { NotesWorkspaceClientPlugin };
export default NotesWorkspaceClientPlugin;
