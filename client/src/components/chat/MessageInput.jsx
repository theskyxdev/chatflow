import { useState, useRef, useEffect, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import EmojiPicker from 'emoji-picker-react';
import useSocket from '../../hooks/useSocket';
import useThemeStore from '../../store/useThemeStore';
import { messageSchema } from '../../utils/validation';

const TYPING_THROTTLE_MS = 1500;
const STOP_TYPING_DELAY_MS = 2000;

function MessageInput({ conversation, sendMessage }) {
  const { sendTyping, sendStopTyping } = useSocket();
  const { theme } = useThemeStore();
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  const typingTimeoutRef = useRef(null);
  const lastTypingEmitRef = useRef(0);
  const isTypingRef = useRef(false);
  const inputRef = useRef(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
    setValue,
    watch,
  } = useForm({
    resolver: zodResolver(messageSchema),
    defaultValues: { text: '' },
  });

  const text = watch('text');
  const conversationId = conversation?._id;
  const textField = register('text');

  const stopTypingNow = useCallback(
    (targetConvId = conversationId) => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }
      if (isTypingRef.current && targetConvId) {
        isTypingRef.current = false;
        lastTypingEmitRef.current = 0;
        sendStopTyping(targetConvId);
      }
    },
    [conversationId, sendStopTyping]
  );

  // Stop typing when switching conversations or unmounting
  useEffect(() => {
    return () => {
      stopTypingNow(conversationId);
    };
  }, [conversationId, stopTypingNow]);

  // Throttled typing indicator + immediate stop_typing when input is cleared
  useEffect(() => {
    if (!conversationId) return;

    if (!text.trim()) {
      stopTypingNow(conversationId);
      return;
    }

    const now = Date.now();
    if (!isTypingRef.current || now - lastTypingEmitRef.current >= TYPING_THROTTLE_MS) {
      isTypingRef.current = true;
      lastTypingEmitRef.current = now;
      sendTyping(conversationId);
    }

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      stopTypingNow(conversationId);
    }, STOP_TYPING_DELAY_MS);
  }, [text, conversationId, sendTyping, stopTypingNow]);

  const onSubmit = async (data) => {
    const trimmed = data.text.trim();
    if (!trimmed) return;

    sendMessage(conversationId, trimmed);
    stopTypingNow(conversationId);
    reset();
  };

  const handleEmojiClick = (emojiObject) => {
    setValue('text', `${text}${emojiObject.emoji}`, { shouldValidate: true });
    inputRef.current?.focus();
  };

  return (
    <div className="p-4 border-t border-gray-200 dark:border-dark-800">
      {/* Emoji picker */}
      {showEmojiPicker && (
        <div className="mb-3 flex justify-center">
          <EmojiPicker
            onEmojiClick={handleEmojiClick}
            theme={theme === 'dark' ? 'dark' : 'light'}
            height={300}
            width="100%"
          />
        </div>
      )}

      {/* Input form */}
      <form onSubmit={handleSubmit(onSubmit)} className="flex items-end gap-2">
        <input
          {...textField}
          ref={(el) => {
            textField.ref(el);
            inputRef.current = el;
          }}
          type="text"
          placeholder="Type a message..."
          className="input py-2 text-sm flex-1"
          disabled={isSubmitting}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit(onSubmit)();
            }
          }}
        />

        {/* Emoji button */}
        <button
          type="button"
          onClick={() => setShowEmojiPicker(!showEmojiPicker)}
          className="p-2 hover:bg-gray-100 dark:hover:bg-dark-800 rounded-lg transition"
          disabled={isSubmitting}
          aria-label="Toggle emoji picker"
        >
          <span className="text-xl">😊</span>
        </button>

        {/* Send button */}
        <button
          type="submit"
          disabled={isSubmitting || !text.trim()}
          className="p-2 bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white rounded-lg transition"
          aria-label="Send message"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
          </svg>
        </button>
      </form>

      {errors.text && (
        <p className="text-red-500 text-xs mt-2">{errors.text.message}</p>
      )}
    </div>
  );
}

export default MessageInput;
