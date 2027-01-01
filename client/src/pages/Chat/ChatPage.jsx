import { useEffect, useState, useMemo } from 'react';
import useAuthStore from '../../store/useAuthStore';
import useChatStore from '../../store/useChatStore';
import useSocket from '../../hooks/useSocket';
import MainLayout from '../../components/layout/MainLayout';
import ConversationList from '../../components/chat/ConversationList';
import ChatWindow from '../../components/chat/ChatWindow';
import SearchUsers from '../../components/chat/SearchUsers';
import EmptyState from '../../components/common/EmptyState';

const extractId = (value) => {
  if (!value) return '';
  if (typeof value === 'object') return String(value._id || '');
  return String(value);
};

function ChatPage() {
  const { user } = useAuthStore();
  const {
    currentConversation,
    conversations,
    isLoadingConversations,
    setCurrentConversation,
  } = useChatStore();
  useSocket();

  const [showSearch, setShowSearch] = useState(false);
  const [conversationFilter, setConversationFilter] = useState('');

  useEffect(() => {
    useChatStore.getState().fetchConversations();
  }, []);

  const currentUserId = extractId(user);

  const filteredConversations = useMemo(() => {
    const query = conversationFilter.trim().toLowerCase();
    if (!query) return conversations;

    return conversations.filter((conv) => {
      const otherUser = (conv.participants || []).find(
        (p) => extractId(p) !== currentUserId
      );
      const nameMatch = otherUser?.name?.toLowerCase().includes(query);
      const usernameMatch = otherUser?.username?.toLowerCase().includes(query);
      const messageMatch = conv.lastMessage?.text?.toLowerCase().includes(query);
      return Boolean(nameMatch || usernameMatch || messageMatch);
    });
  }, [conversations, conversationFilter, currentUserId]);

  const handleBackToList = () => {
    setCurrentConversation(null);
  };

  return (
    <MainLayout
      user={user}
      onMenuClick={currentConversation ? handleBackToList : undefined}
    >
      <div className="flex h-full gap-4">
        {/* Sidebar: on mobile, visible only when no conversation is open */}
        <div
          className={`w-full md:w-80 flex-col bg-white dark:bg-dark-900 rounded-xl border border-gray-200 dark:border-dark-800 ${
            currentConversation ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Header */}
          <div className="p-4 border-b border-gray-200 dark:border-dark-800">
            <div className="flex items-center justify-between mb-4">
              <h1 className="text-xl font-bold">Messages</h1>
              <button
                type="button"
                onClick={() => setShowSearch((prev) => !prev)}
                className="p-2 hover:bg-gray-100 dark:hover:bg-dark-800 rounded-lg transition"
                title={showSearch ? 'Close user search' : 'Search users'}
                aria-label={showSearch ? 'Close user search' : 'Search users'}
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
              </button>
            </div>

            {/* Search users or filter existing conversations */}
            {showSearch ? (
              <SearchUsers onSelect={() => setShowSearch(false)} />
            ) : (
              <div className="relative">
                <input
                  type="text"
                  value={conversationFilter}
                  onChange={(e) => setConversationFilter(e.target.value)}
                  placeholder="Search conversations..."
                  className="input py-2 text-sm pr-8"
                  aria-label="Search conversations"
                />
                {conversationFilter && (
                  <button
                    type="button"
                    onClick={() => setConversationFilter('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                    aria-label="Clear search"
                  >
                    ✕
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Conversations List */}
          <div className="flex-1 overflow-y-auto">
            {isLoadingConversations ? (
              <div className="p-4">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="flex gap-3 mb-3 p-3 rounded-lg">
                    <div className="skeleton w-12 h-12 rounded-full flex-shrink-0"></div>
                    <div className="flex-1 space-y-2">
                      <div className="skeleton h-4 w-3/4 rounded"></div>
                      <div className="skeleton h-3 w-full rounded"></div>
                    </div>
                  </div>
                ))}
              </div>
            ) : conversations.length === 0 ? (
              <div className="p-4 text-center text-gray-500">
                <p>No conversations yet</p>
                <p className="text-sm">Start a new conversation by searching for users</p>
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-4 text-center text-gray-500">
                <p>No conversations match "{conversationFilter}"</p>
              </div>
            ) : (
              <ConversationList conversations={filteredConversations} />
            )}
          </div>
        </div>

        {/* Chat Window: on mobile, visible only when a conversation is open */}
        {currentConversation ? (
          <div className="flex-1 flex flex-col bg-white dark:bg-dark-900 rounded-xl border border-gray-200 dark:border-dark-800 overflow-hidden">
            <ChatWindow conversation={currentConversation} onBack={handleBackToList} />
          </div>
        ) : (
          <div className="flex-1 hidden md:flex">
            <EmptyState
              title="No conversation selected"
              description="Choose a conversation to start chatting"
              icon="💬"
            />
          </div>
        )}
      </div>
    </MainLayout>
  );
}

export default ChatPage;
