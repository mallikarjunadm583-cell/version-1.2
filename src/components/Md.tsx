import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function Md({ text }: { text: string }) {
  return (
    <div className="md break-words text-[15px]">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
