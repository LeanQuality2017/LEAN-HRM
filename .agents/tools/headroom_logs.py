"""Compress sanitized tool text on stdin. Keep the original outside this tool."""
import os
import sys

os.environ["HEADROOM_OFFLINE"] = "1"
from headroom import compress


def main():
    text = sys.stdin.read()
    if not text.strip():
        return
    if len(text) < 8000:
        sys.stdout.write(text)
        return
    messages = [
        {"role": "user", "content": "Summarize tool output and retain diagnostics."},
        {"role": "assistant", "content": None, "tool_calls": [
            {"id": "log", "type": "function", "function": {"name": "logs", "arguments": "{}"}}
        ]},
        {"role": "tool", "tool_call_id": "log", "content": text},
    ]
    result = compress(messages, model="gpt-4o")
    print("Headroom token estimates:", result.tokens_before, "->", result.tokens_after, file=sys.stderr)
    sys.stdout.write(result.messages[-1]["content"])


if __name__ == "__main__":
    main()
