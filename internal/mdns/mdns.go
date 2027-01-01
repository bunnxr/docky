// Package mdns answers for one name, such as docky.local, on the home network.
package mdns

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"syscall"
	"time"

	"golang.org/x/net/dns/dnsmessage"
	"golang.org/x/net/ipv4"
	"golang.org/x/sys/unix"
)

var group = &net.UDPAddr{IP: net.IPv4(224, 0, 0, 251), Port: 5353}

const (
	ttl    = 120
	unique = 1 << 15 // "this is the only answer" in an answer, "answer me directly" in a question
)

type server struct {
	p    *ipv4.PacketConn
	name string
	ifs  map[int]*net.Interface
}

// Run answers until ctx ends. ready gets the name that is used, again when it changes.
func Run(ctx context.Context, name string, ready func(string)) error {
	lc := net.ListenConfig{Control: func(_, _ string, rc syscall.RawConn) error {
		var err error
		rc.Control(func(fd uintptr) {
			err = errors.Join(unix.SetsockoptInt(int(fd), unix.SOL_SOCKET, unix.SO_REUSEADDR, 1), unix.SetsockoptInt(int(fd), unix.SOL_SOCKET, unix.SO_REUSEPORT, 1))
		})
		return err
	}}
	conn, err := lc.ListenPacket(ctx, "udp4", "0.0.0.0:5353")
	if err != nil {
		return err
	}
	defer conn.Close()
	s := &server{p: ipv4.NewPacketConn(conn), ifs: map[int]*net.Interface{}}
	s.p.SetControlMessage(ipv4.FlagInterface, true)
	s.p.SetMulticastTTL(255)
	s.p.SetMulticastLoopback(true)
	s.join()
	for n := 1; ; n++ {
		s.name = name + ".local."
		if n > 1 {
			s.name = fmt.Sprintf("%s-%d.local.", name, n)
		}
		taken, err := s.taken(ctx)
		if err != nil {
			return err
		}
		if !taken {
			break
		}
	}
	ready(strings.TrimSuffix(s.name, "."))
	s.announce(ttl)
	go func() {
		<-ctx.Done()
		s.announce(0) // goodbye
		conn.Close()
	}()
	go func() { // networks that come and go
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if s.join() {
					s.announce(ttl)
				}
			}
		}
	}()
	buf := make([]byte, 9000)
	for {
		n, cm, from, err := s.p.ReadFrom(buf)
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		if cm != nil {
			s.answer(buf[:n], cm.IfIndex, from)
		}
	}
}

func usable(i net.Interface) bool {
	if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagMulticast == 0 || i.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 {
		return false
	}
	for _, p := range []string{"docker", "br-", "veth", "virbr", "tun", "tap", "wg", "tailscale", "zt", "cni", "flannel", "cali"} {
		if strings.HasPrefix(i.Name, p) {
			return false
		}
	}
	return true
}

func (s *server) join() bool {
	l, _ := net.Interfaces()
	fresh := false
	for _, i := range l {
		if usable(i) && s.ifs[i.Index] == nil && s.p.JoinGroup(&i, group) == nil {
			s.ifs[i.Index] = &i
			fresh = true
		}
	}
	return fresh
}

func addrs(i *net.Interface) (out [][4]byte) {
	l, _ := i.Addrs()
	for _, a := range l {
		if n, ok := a.(*net.IPNet); ok {
			if v := n.IP.To4(); v != nil {
				out = append(out, [4]byte(v))
			}
		}
	}
	return
}

// taken asks if another machine has the name.
func (s *server) taken(ctx context.Context) (bool, error) {
	n, err := dnsmessage.NewName(s.name)
	if err != nil {
		return false, err
	}
	q := dnsmessage.Message{Questions: []dnsmessage.Question{{Name: n, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET}}}
	b, err := q.Pack()
	if err != nil {
		return false, err
	}
	mine := map[[4]byte]bool{}
	l, _ := net.Interfaces()
	for _, i := range l {
		for _, a := range addrs(&i) {
			mine[a] = true
		}
	}
	buf := make([]byte, 9000)
	defer s.p.SetReadDeadline(time.Time{})
	for range 3 {
		for _, i := range s.ifs {
			s.p.WriteTo(b, &ipv4.ControlMessage{IfIndex: i.Index}, group)
		}
		s.p.SetReadDeadline(time.Now().Add(250 * time.Millisecond))
		for {
			k, _, _, err := s.p.ReadFrom(buf)
			if err != nil {
				break
			}
			var m dnsmessage.Message
			if m.Unpack(buf[:k]) != nil || !m.Response {
				continue
			}
			for _, a := range m.Answers {
				if r, ok := a.Body.(*dnsmessage.AResource); ok && strings.EqualFold(a.Header.Name.String(), s.name) && !mine[r.A] {
					return true, nil
				}
			}
		}
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
	}
	return false, nil
}

func (s *server) reply(i *net.Interface, life uint32, id uint16, legacy bool, qs []dnsmessage.Question) []byte {
	n, err := dnsmessage.NewName(s.name)
	if err != nil {
		return nil
	}
	class := dnsmessage.ClassINET | unique
	m := dnsmessage.Message{Header: dnsmessage.Header{Response: true, Authoritative: true}}
	if legacy {
		class, life = dnsmessage.ClassINET, min(life, 10)
		m.ID, m.Questions = id, qs
	}
	as := addrs(i)
	if len(as) == 0 {
		return nil
	}
	for _, a := range as {
		m.Answers = append(m.Answers, dnsmessage.Resource{Header: dnsmessage.ResourceHeader{Name: n, Type: dnsmessage.TypeA, Class: class, TTL: life}, Body: &dnsmessage.AResource{A: a}})
	}
	// NSEC: there is an A record and nothing else, so nobody waits for an IPv6 address
	wire := []byte{}
	for _, l := range strings.Split(strings.TrimSuffix(s.name, "."), ".") {
		wire = append(append(wire, byte(len(l))), l...)
	}
	wire = append(wire, 0, 0, 1, 0x40)
	m.Additionals = []dnsmessage.Resource{{Header: dnsmessage.ResourceHeader{Name: n, Type: 47, Class: class, TTL: life}, Body: &dnsmessage.UnknownResource{Type: 47, Data: wire}}}
	b, _ := m.Pack()
	return b
}

func (s *server) announce(life uint32) {
	for _, i := range s.ifs {
		if b := s.reply(i, life, 0, false, nil); b != nil {
			s.p.WriteTo(b, &ipv4.ControlMessage{IfIndex: i.Index}, group)
		}
	}
}

func (s *server) answer(b []byte, ifi int, from net.Addr) {
	i := s.ifs[ifi]
	if i == nil {
		return
	}
	var p dnsmessage.Parser
	h, err := p.Start(b)
	if err != nil || h.Response {
		return
	}
	qs, err := p.AllQuestions()
	if err != nil {
		return
	}
	for _, q := range qs {
		if !strings.EqualFold(q.Name.String(), s.name) || q.Type != dnsmessage.TypeA && q.Type != dnsmessage.TypeAAAA && q.Type != 255 {
			continue
		}
		to, legacy := net.Addr(group), false
		if u, ok := from.(*net.UDPAddr); ok && u.Port != 5353 {
			to, legacy = from, true
		} else if q.Class&unique != 0 {
			to = from
		}
		q.Class &^= unique
		if r := s.reply(i, ttl, h.ID, legacy, []dnsmessage.Question{q}); r != nil {
			s.p.WriteTo(r, &ipv4.ControlMessage{IfIndex: ifi}, to)
		}
		return
	}
}
