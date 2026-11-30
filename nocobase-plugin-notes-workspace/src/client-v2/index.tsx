import React, { useEffect, useState } from 'react';
import { Plugin } from '@nocobase/client-v2';
import { AdminNotes } from '../../../nocobase-workspace/src/admin';
import { api, type SessionUser } from '../../../nocobase-workspace/src/api';
import adminStyles from '../../../nocobase-workspace/src/admin.css?inline';

function NativeNotesAdmin() {
  const [user, setUser] = useState<SessionUser>();
  const [error, setError] = useState('');

  useEffect(() => {
    api.setToken(localStorage.getItem('NOCOBASE_TOKEN') || '');
    void api.currentUser().then(setUser).catch((reason) => {
      setError(reason instanceof Error ? reason.message : '无法加载管理员信息');
    });
  }, []);

  if (error) {
    return <div style={{ padding: 24, color: '#d14343' }}>{error}</div>;
  }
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
      <AdminNotes user={user} embedded onLogout={() => location.assign('/v/signin')} />
    </div>
  );
}

class NotesWorkspaceClientV2Plugin extends Plugin {
  async load() {
    this.app.pluginSettingsManager.addMenuItem({
      key: 'notes-workspace',
      title: '笔记管理',
      icon: 'FileTextOutlined',
      sort: -80,
    });
    this.app.pluginSettingsManager.addPageTabItem({
      menuKey: 'notes-workspace',
      key: 'index',
      title: '笔记管理',
      Component: NativeNotesAdmin,
    });
  }
}

export { NotesWorkspaceClientV2Plugin };
export default NotesWorkspaceClientV2Plugin;
