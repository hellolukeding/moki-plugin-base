package main

import (
	"fmt"
	"os"

	"moki-plugin-base/server/internal/config"
	"moki-plugin-base/server/internal/mcp"
)

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "--version" || os.Args[1] == "-v") {
		fmt.Printf("%s %s\n", config.PluginName, config.Version)
		return
	}
	srv := mcp.NewServer()
	if err := srv.RunStdio(os.Stdin, os.Stdout); err != nil {
		fmt.Fprintf(os.Stderr, "[%s] fatal: %v\n", config.PluginName, err)
		os.Exit(1)
	}
}
